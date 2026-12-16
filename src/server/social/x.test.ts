import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { authFilePath, persistOAuthTokens, readStoredOAuth } from 'loopzero-agents/auth'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { joinThread } from '../../shared/limits'
import { PublishError } from '../queue/publish'

import {
  finishXConnect,
  startXConnect,
  X_STATE_COOKIE,
  X_STORE,
  xAccessToken,
  xApiAccount,
  xConnected,
  xOtherAccounts,
  xPublisher,
} from './x'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
type Call = { url: string; init?: RequestInit }

const NOW = Date.parse('2026-12-05T12:00:00Z')
let home: string
let env: NodeJS.ProcessEnv
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'x-'))
  env = {
    X_CLIENT_ID: 'client',
    X_CLIENT_SECRET: 'secret',
    LOOPGTM_DOMAIN: 'gtm.example',
    LOOPZERO_AUTH_HOME: home,
  }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const basic = `Basic ${Buffer.from('client:secret').toString('base64')}`
const bodyOf = (call: Call) => JSON.parse(String(call.init?.body)) as Record<string, unknown>
const form = (call: Call) => new URLSearchParams(String(call.init?.body))
const header = (call: Call, name: string) => new Headers(call.init?.headers).get(name)

function connected(over: { expires?: number; refresh?: string } = {}) {
  persistOAuthTokens(
    'x',
    {
      access: 'access-1',
      refresh: over.refresh ?? 'refresh-1',
      expires: over.expires ?? NOW + 3_600_000,
      accountId: '42',
    },
    X_STORE,
    env,
  )
}

describe('connecting the X account', () => {
  it('sends the owner to X with PKCE, the scopes to post and read, and a state cookie', () => {
    const start = startXConnect(env)
    const url = new URL(start.headers.get('location')!)
    expect(`${url.origin}${url.pathname}`).toBe('https://x.com/i/oauth2/authorize')
    expect(url.searchParams.get('client_id')).toBe('client')
    expect(url.searchParams.get('redirect_uri')).toBe('https://gtm.example/api/connect/x/callback')
    expect(url.searchParams.get('scope')).toBe(
      'tweet.read tweet.write users.read media offline.access',
    )
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    const cookie = start.headers.get('set-cookie')!
    expect(cookie).toContain(`${X_STATE_COOKIE}=`)
    expect(cookie).toContain('Path=/api/connect/x/callback')
    expect(cookie).toContain('HttpOnly')
    // The verifier stays in the cookie; X only ever sees its hash.
    const [state, verifier] = cookie.split(';')[0]!.split('=')[1]!.split('.')
    expect(url.searchParams.get('state')).toBe(state)
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verifier!).digest('base64url'),
    )
  })

  it('trades the code with the verifier and the app secret, and keeps the tokens 0600', async () => {
    const start = startXConnect(env)
    const pair = start.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!
    const [state, verifier] = pair.split('.')
    const calls: Call[] = []
    const fetch: Fetch = async (url, init) => {
      calls.push({ url, init })
      return url.endsWith('/2/oauth2/token')
        ? Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 7200 })
        : Response.json({ data: { id: '42', username: 'getloopscale' } })
    }
    const done = await finishXConnect(
      new Request(`https://gtm.example/api/connect/x/callback?code=abc&state=${state}`, {
        headers: { cookie: `${X_STATE_COOKIE}=${pair}` },
      }),
      { env, fetch, now: () => NOW },
    )
    expect(done.headers.get('location')).toBe('/setup?x=connected')
    expect(calls[0]!.url).toBe('https://api.x.com/2/oauth2/token')
    expect(header(calls[0]!, 'authorization')).toBe(basic)
    expect(Object.fromEntries(form(calls[0]!))).toEqual({
      grant_type: 'authorization_code',
      code: 'abc',
      redirect_uri: 'https://gtm.example/api/connect/x/callback',
      code_verifier: verifier,
      client_id: 'client',
    })
    expect(calls[1]!.url).toBe('https://api.x.com/2/users/me')
    expect(readStoredOAuth(X_STORE, env)).toMatchObject({
      access: 'a',
      refresh: 'r',
      expires: NOW + 7_200_000,
      account_id: '42',
    })
    expect(statSync(authFilePath(X_STORE, env)).mode & 0o777).toBe(0o600)
    expect(xConnected(env)).toBe(true)
  })

  it('refuses a callback whose state does not match the cookie, and keeps nothing', async () => {
    const done = await finishXConnect(
      new Request('https://gtm.example/api/connect/x/callback?code=abc&state=forged', {
        headers: { cookie: `${X_STATE_COOKIE}=other.verifier` },
      }),
      { env, fetch: async () => Response.json({}) },
    )
    expect(done.headers.get('location')).toBe('/setup?x=state')
    expect(xConnected(env)).toBe(false)
  })
})

/** Goes through X's consent screen as the account `id`, which X names `username`. */
async function connectAs(id: string, username: string, access: string) {
  const start = startXConnect(env)
  const pair = start.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!
  const [state] = pair.split('.')
  const fetch: Fetch = async (url) =>
    url.endsWith('/2/oauth2/token')
      ? Response.json({
          access_token: access,
          refresh_token: `${access}-refresh`,
          expires_in: 7200,
        })
      : Response.json({ data: { id, username } })
  return finishXConnect(
    new Request(`https://gtm.example/api/connect/x/callback?code=abc&state=${state}`, {
      headers: { cookie: `${X_STATE_COOKIE}=${pair}` },
    }),
    { env, fetch, now: () => NOW },
  )
}

describe('connecting a second X account', () => {
  it('keeps it beside the first one, each with its own tokens', async () => {
    connected()

    const done = await connectAs('77', 'LoopScaleDevs', 'devs-access')

    expect(done.headers.get('location')).toBe('/setup?x=connected')
    expect(readStoredOAuth(X_STORE, env)).toMatchObject({ access: 'access-1', account_id: '42' })
    expect(xOtherAccounts(env)).toEqual(['loopscaledevs'])
    expect(await xAccessToken({ env, now: () => NOW })).toBe('access-1')
    expect(await xAccessToken({ env, now: () => NOW, account: 'loopscaledevs' })).toBe(
      'devs-access',
    )
  })

  it('replaces the first account when that same account connects again', async () => {
    connected()

    await connectAs('42', 'getloopscale', 'access-2')

    expect(readStoredOAuth(X_STORE, env)).toMatchObject({ access: 'access-2', account_id: '42' })
    expect(xOtherAccounts(env)).toEqual([])
  })

  it('posts as the second account, with its token, checking its own timeline', async () => {
    connected()
    await connectAs('77', 'loopscaledevs', 'devs-access')
    const calls: Call[] = []
    const fetch: Fetch = async (url, init) => {
      calls.push({ url, init })
      if (url === 'https://api.x.com/2/tweets') return created('900')()
      throw new Error(`unexpected call ${url}`)
    }

    const out = await xPublisher({ env, fetch, now: () => NOW, account: 'loopscaledevs' })(
      card('Release notes'),
    )

    expect(out).toEqual({ externalUrl: 'https://x.com/i/status/900' })
    expect(header(calls[0]!, 'authorization')).toBe('Bearer devs-access')
  })

  it('says a second account is not connected instead of posting as the first', async () => {
    connected()

    const error = await xPublisher({ env, now: () => NOW, account: 'loopscaledevs' })(
      card('Release notes'),
    ).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PublishError)
    expect((error as Error).message).toMatch(/@loopscaledevs is not connected/)
  })
})

describe('the X access token', () => {
  it('is refreshed with the app secret when it is about to expire, and kept with the new pair', async () => {
    connected({ expires: NOW + 30_000 })
    const calls: Call[] = []
    const token = await xAccessToken({
      env,
      now: () => NOW,
      fetch: async (url, init) => {
        calls.push({ url, init })
        return Response.json({
          access_token: 'access-2',
          refresh_token: 'refresh-2',
          expires_in: 7200,
        })
      },
    })
    expect(token).toBe('access-2')
    expect(header(calls[0]!, 'authorization')).toBe(basic)
    expect(Object.fromEntries(form(calls[0]!))).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: 'client',
    })
    expect(readStoredOAuth(X_STORE, env)).toMatchObject({
      access: 'access-2',
      refresh: 'refresh-2',
      account_id: '42',
    })
  })

  it('refreshes once when two calls need it at the same time, since a refresh token works once', async () => {
    connected({ expires: NOW - 1 })
    let refreshes = 0
    const fetch: Fetch = async () => {
      refreshes++
      await new Promise((resolve) => setTimeout(resolve, 10))
      return Response.json({
        access_token: 'access-2',
        refresh_token: 'refresh-2',
        expires_in: 7200,
      })
    }
    const tokens = await Promise.all([
      xAccessToken({ env, now: () => NOW, fetch }),
      xAccessToken({ env, now: () => NOW, fetch }),
    ])
    expect(tokens).toEqual(['access-2', 'access-2'])
    expect(refreshes).toBe(1)
  })
})

/** X as the publisher sees it: `posts` answers each create in order; the timeline is `timeline`. */
function x(opts: {
  posts: (() => Response | Promise<Response>)[]
  timeline?: () => Response | Promise<Response>
}) {
  const calls: Call[] = []
  let n = 0
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init })
    if (url === 'https://api.x.com/2/tweets') return opts.posts[n++]!()
    if (url.startsWith('https://api.x.com/2/users/42/tweets')) {
      return opts.timeline ? opts.timeline() : Response.json({ meta: { result_count: 0 } })
    }
    throw new Error(`unexpected call ${url}`)
  }
  return {
    calls,
    fetch,
    creates: () => calls.filter((c) => c.url === 'https://api.x.com/2/tweets'),
  }
}
const created =
  (id: string, text = 'text') =>
  () =>
    Response.json({ data: { id, text, edit_history_tweet_ids: [id] } }, { status: 201 })
const card = (body: string, attempt = 1) => ({ id: 'c1', title: null, body, media: [], attempt })
const failure = (fetch: Fetch, body: string, attempt = 1) =>
  xPublisher({ env, fetch, now: () => NOW })(card(body, attempt)).catch((e: unknown) => e)

describe('publishing on X', () => {
  beforeEach(() => connected())

  it('waits for the blog article a summary links to: a page not live yet sends nothing', async () => {
    const api = x({ posts: [created('100'), created('101')] })
    const article = 'https://acme.dev/blog/deploys/'
    const fetch: Fetch = async (url, init) =>
      url === article ? new Response('not found', { status: 404 }) : api.fetch(url, init)
    const out = await xPublisher({ env, fetch, now: () => NOW })({
      ...card(joinThread(['We cut deploys to 40 seconds.', article])),
      payload: { article },
    }).catch((e: unknown) => e)
    expect(out).toBeInstanceOf(PublishError)
    expect((out as PublishError).message).toMatch(/not live yet.*404.*pull request/)
    expect(api.creates()).toEqual([])
  })

  it('posts the summary once the blog article answers', async () => {
    const api = x({ posts: [created('100'), created('101')] })
    const article = 'https://acme.dev/blog/deploys/'
    const fetch: Fetch = async (url, init) =>
      url === article ? new Response('<html></html>', { status: 200 }) : api.fetch(url, init)
    const out = await xPublisher({ env, fetch, now: () => NOW })({
      ...card(joinThread(['We cut deploys to 40 seconds.', article])),
      payload: { article },
    })
    expect(out).toEqual({ externalUrl: 'https://x.com/i/status/100' })
    expect(api.creates()).toHaveLength(2)
  })

  it('posts a single post as the owner and links it', async () => {
    const api = x({ posts: [created('100')] })
    const out = await xPublisher({ env, fetch: api.fetch, now: () => NOW })(
      card('Hello from LoopGTM'),
    )
    expect(out).toEqual({ externalUrl: 'https://x.com/i/status/100' })
    expect(header(api.calls[0]!, 'authorization')).toBe('Bearer access-1')
    expect(bodyOf(api.calls[0]!)).toEqual({ text: 'Hello from LoopGTM' })
  })

  it('posts a thread as replies, each to the one before, and links the first post', async () => {
    const api = x({ posts: [created('100'), created('101'), created('102')] })
    const out = await xPublisher({ env, fetch: api.fetch, now: () => NOW })(
      card(joinThread(['One', 'Two', 'Three'])),
    )
    expect(out).toEqual({ externalUrl: 'https://x.com/i/status/100' })
    expect(api.creates().map(bodyOf)).toEqual([
      { text: 'One' },
      { text: 'Two', reply: { in_reply_to_tweet_id: '100' } },
      { text: 'Three', reply: { in_reply_to_tweet_id: '101' } },
    ])
  })

  describe('a card with files', () => {
    const ID = '00000000-0000-4000-8000-000000000000'
    const VIDEO = { url: `/api/projects/${ID}/videos/${ID}?ratio=1:1`, alt: 'A film' }
    const CHUNK = 4 * 1024 * 1024
    const film =
      (bytes = CHUNK + 10) =>
      async () => ({
        name: 'film.mp4',
        mimeType: 'video/mp4',
        buffer: Buffer.alloc(bytes, 7),
      })
    /** X's upload endpoints in front of the posting ones; `states` answers finalize, then each status. */
    function uploads(
      api: ReturnType<typeof x>,
      states: (string | undefined)[] = [undefined],
      initialize: () => Response = () => Response.json({ data: { id: '900' } }),
    ) {
      const calls: Call[] = []
      let n = 0
      const answer = () => {
        const state = states[Math.min(n++, states.length - 1)]
        const processing_info = state && { state, check_after_secs: 3 }
        return Response.json({ data: { id: '900', ...(state ? { processing_info } : {}) } })
      }
      const fetch: Fetch = async (url, init) => {
        if (!url.startsWith('https://api.x.com/2/media/upload')) return api.fetch(url, init)
        calls.push({ url, init })
        if (url.endsWith('/initialize')) return initialize()
        if (url.endsWith('/append')) return Response.json({ data: { expires_at: 1 } })
        return answer()
      }
      return { calls, fetch }
    }
    const publish = (
      fetch: Fetch,
      over: Partial<Parameters<typeof xPublisher>[0]> = {},
      media = [VIDEO],
      attempt = 1,
    ) =>
      xPublisher({ env, fetch, now: () => NOW, load: film(), sleep: async () => {}, ...over })({
        ...card(joinThread(['One', 'Two']), attempt),
        media,
      })

    it('uploads the video in chunks and attaches it to the first post only', async () => {
      const api = x({ posts: [created('100'), created('101')] })
      const up = uploads(api)
      await publish(up.fetch)
      expect(bodyOf(up.calls[0]!)).toEqual({
        media_type: 'video/mp4',
        total_bytes: CHUNK + 10,
        media_category: 'tweet_video',
      })
      const parts = up.calls.filter((c) => c.url.endsWith('/900/append'))
      const forms = parts.map((c) => c.init!.body as FormData)
      expect(forms.map((f) => f.get('segment_index'))).toEqual(['0', '1'])
      expect(forms.map((f) => (f.get('media') as Blob).size)).toEqual([CHUNK, 10])
      expect(up.calls.at(-1)!.url).toBe('https://api.x.com/2/media/upload/900/finalize')
      expect(api.creates().map(bodyOf)).toEqual([
        { text: 'One', media: { media_ids: ['900'] } },
        { text: 'Two', reply: { in_reply_to_tweet_id: '100' } },
      ])
    })

    it('waits as long as X asks while the video is processed, then posts', async () => {
      const api = x({ posts: [created('100'), created('101')] })
      const up = uploads(api, ['pending', 'in_progress', 'succeeded'])
      const waits: number[] = []
      await publish(up.fetch, { sleep: async (ms) => void waits.push(ms) })
      expect(waits).toEqual([3000, 3000])
      expect(up.calls.at(-1)!.url).toBe(
        'https://api.x.com/2/media/upload?command=STATUS&media_id=900',
      )
      expect(api.creates()).toHaveLength(2)
    })

    it.each([
      ['X cannot process the video', ['failed'], undefined, /could not process film\.mp4/, false],
      [
        'the connection may not upload files',
        [undefined],
        () => Response.json({ detail: 'Forbidden' }, { status: 403 }),
        /connect X again on the Setup page/,
        false,
      ],
      [
        'X is down while the file uploads',
        [undefined],
        () => new Response('', { status: 503 }),
        /HTTP 503/,
        true,
      ],
    ])('posts nothing when %s', async (_, states, initialize, message, retryable) => {
      const api = x({ posts: [] })
      const error = await publish(uploads(api, states, initialize).fetch).catch((e: unknown) => e)
      expect(error).toMatchObject({
        created: false,
        retryable,
        message: expect.stringMatching(message),
      })
      expect(api.creates()).toEqual([])
    })

    it('gives up on a video X never finishes processing, with nothing posted', async () => {
      const api = x({ posts: [] })
      const error = await publish(uploads(api, ['in_progress']).fetch).catch((e: unknown) => e)
      expect(error).toMatchObject({ created: false, retryable: true })
      expect(api.creates()).toEqual([])
    })

    it('refuses a file it cannot read and a mix X does not take, before any call', async () => {
      const api = x({ posts: [] })
      const up = uploads(api)
      const unreadable = await publish(up.fetch, {
        load: async () => Promise.reject(new Error('no ready 1:1 file')),
      }).catch((e: unknown) => e)
      expect(unreadable).toMatchObject({
        created: false,
        retryable: false,
        message: expect.stringContaining('no ready 1:1 file'),
      })
      const two = await publish(up.fetch, {}, [VIDEO, VIDEO]).catch((e: unknown) => e)
      expect(two).toMatchObject({ created: false, retryable: false })
      expect([...up.calls, ...api.calls]).toEqual([])
    })

    it('does not upload again when an earlier attempt already put the first post out', async () => {
      const api = x({
        posts: [created('101')],
        timeline: () => Response.json({ data: [{ id: '100', text: 'One' }], meta: {} }),
      })
      const up = uploads(api)
      await publish(up.fetch, {}, [VIDEO], 2)
      expect(up.calls).toEqual([])
      expect(api.creates().map(bodyOf)).toEqual([
        { text: 'Two', reply: { in_reply_to_tweet_id: '100' } },
      ])
    })
  })

  it('says a refused first post created nothing, and that a rate limit can be tried again', async () => {
    const limited = await failure(
      x({ posts: [() => Response.json({ title: 'Too Many Requests' }, { status: 429 })] }).fetch,
      'Hi',
    )
    expect(limited).toBeInstanceOf(PublishError)
    expect(limited).toMatchObject({ created: false, retryable: true })
    const refused = await failure(
      x({ posts: [() => Response.json({ detail: 'Forbidden' }, { status: 403 })] }).fetch,
      'Hi',
    )
    expect(refused).toMatchObject({ created: false, retryable: false })
    expect((refused as Error).message).toContain('X refused post 1 of 1: HTTP 403')
  })

  it('asks to connect again when X refuses the token, without trying to post twice', async () => {
    const api = x({ posts: [() => Response.json({ title: 'Unauthorized' }, { status: 401 })] })
    const error = await failure(api.fetch, 'Hi')
    expect(error).toMatchObject({ created: false, retryable: false })
    expect((error as Error).message).toContain('connect X again on the Setup page')
    expect(api.creates()).toHaveLength(1)
  })

  it('looks at its own recent posts after a timeout, and goes on when the post is there', async () => {
    const api = x({
      posts: [
        () => {
          throw new Error('socket hang up')
        },
        created('101'),
      ],
      timeline: () =>
        Response.json({
          data: [
            { id: '100', text: 'One, see https://t.co/abc', created_at: '2026-12-05T12:00:01Z' },
          ],
        }),
    })
    const out = await xPublisher({ env, fetch: api.fetch, now: () => NOW })(
      card(joinThread(['One, see https://www.getloopscale.com/pricing', 'Two'])),
    )
    expect(out).toEqual({ externalUrl: 'https://x.com/i/status/100' })
    expect(api.creates().map(bodyOf)[1]).toEqual({
      text: 'Two',
      reply: { in_reply_to_tweet_id: '100' },
    })
    const lookup = api.calls.find((c) => c.url.includes('/users/42/tweets'))!
    expect(new URL(lookup.url).searchParams.get('start_time')).toBe('2026-12-05T11:50:00.000Z')
  })

  it('says nothing was created when the timeout left no post on the account', async () => {
    const error = await failure(
      x({
        posts: [() => new Response('upstream', { status: 503 })],
        timeline: () => Response.json({ meta: { result_count: 0 } }),
      }).fetch,
      'Hi',
    )
    expect(error).toMatchObject({ created: false, retryable: true })
  })

  it('leaves the card for a check when the account cannot be read after a timeout', async () => {
    const error = await failure(
      x({
        posts: [() => new Response('upstream', { status: 503 })],
        timeline: () => new Response('down', { status: 503 }),
      }).fetch,
      'Hi',
    )
    expect(error).toMatchObject({ created: 'unknown' })
  })

  it('names the posts already out when a thread stops halfway, and leaves the card for a check', async () => {
    const error = await failure(
      x({
        posts: [created('100'), () => Response.json({ detail: 'Forbidden' }, { status: 403 })],
      }).fetch,
      joinThread(['One', 'Two']),
    )
    expect(error).toMatchObject({ created: 'unknown' })
    expect((error as Error).message).toBe(
      'X refused post 2 of 2: HTTP 403 {"detail":"Forbidden"}. Already out: https://x.com/i/status/100',
    )
  })

  it('on a second attempt, skips the posts already on the account and finishes the thread', async () => {
    const api = x({
      posts: [created('101')],
      timeline: () =>
        Response.json({ data: [{ id: '100', text: 'One', created_at: '2026-12-05T11:59:00Z' }] }),
    })
    const out = await xPublisher({ env, fetch: api.fetch, now: () => NOW })(
      card(joinThread(['One', 'Two']), 2),
    )
    expect(out).toEqual({ externalUrl: 'https://x.com/i/status/100' })
    expect(api.creates().map(bodyOf)).toEqual([
      { text: 'Two', reply: { in_reply_to_tweet_id: '100' } },
    ])
  })

  it('says X is not connected when the expired credential has no refresh token', async () => {
    persistOAuthTokens('x', { access: 'x.only', expires: NOW - 1000 }, X_STORE, env)
    const calls: Call[] = []
    const fetch: Fetch = (url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) })
      return Promise.resolve(Response.json({}))
    }

    const token = xAccessToken({ env, fetch, now: () => NOW })

    await expect(token).rejects.toThrow('X is not connected: connect it on the Setup page')
    expect(calls).toHaveLength(0)
  })

  it('says X is not connected before calling anything', async () => {
    rmSync(home, { recursive: true, force: true })
    const api = x({ posts: [] })
    const error = await failure(api.fetch, 'Hi')
    expect(error).toMatchObject({ created: false, retryable: false })
    expect((error as Error).message).toBe('X is not connected: connect it on the Setup page')
    expect(api.calls).toHaveLength(0)
  })
})

describe('the account the X API posts as', () => {
  const connectedAs = (accountId: string) =>
    persistOAuthTokens(
      'x',
      { access: 'access-1', refresh: 'refresh-1', expires: NOW + 3_600_000, accountId },
      X_STORE,
      env,
    )

  it('is the lowercase user name of the connected account, read from X once', async () => {
    connectedAs('701')
    const calls: Call[] = []
    const fetch: Fetch = (url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) })
      return Promise.resolve(Response.json({ data: { id: '701', username: 'AcmeHQ' } }))
    }

    expect(await xApiAccount({ env, fetch, now: () => NOW })).toBe('acmehq')
    expect(await xApiAccount({ env, fetch, now: () => NOW })).toBe('acmehq')

    expect(calls.map((c) => c.url)).toEqual(['https://api.x.com/2/users/me'])
    expect(header(calls[0]!, 'authorization')).toBe('Bearer access-1')
  })

  it('is none when X is not connected', async () => {
    const fetch: Fetch = () => Promise.reject(new Error('no call expected'))

    expect(await xApiAccount({ env, fetch, now: () => NOW })).toBeNull()
  })

  it('fails loudly when X does not say who the account is', async () => {
    connectedAs('702')
    const fetch: Fetch = () => Promise.resolve(new Response('busy', { status: 503 }))

    await expect(xApiAccount({ env, fetch, now: () => NOW })).rejects.toThrow('HTTP 503')
  })
})
