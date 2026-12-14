import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { authFilePath, readAuthFile } from 'loopzero-agents/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PublishError } from '../queue/publish'

import {
  finishLinkedinConnect,
  LINKEDIN_STATE_COOKIE,
  LINKEDIN_STORE,
  linkedinPublisher,
  startLinkedinConnect,
} from './linkedin'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

let home: string
let env: NodeJS.ProcessEnv
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'linkedin-'))
  env = {
    LINKEDIN_CLIENT_ID: 'client',
    LINKEDIN_CLIENT_SECRET: 'secret',
    LOOPGTM_DOMAIN: 'gtm.example',
    LOOPZERO_AUTH_HOME: home,
  }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const linkedin: Fetch = async (url) =>
  url.endsWith('/oauth/v2/accessToken')
    ? Response.json({ access_token: 'tok', expires_in: 5_184_000 })
    : Response.json({ sub: 'member123', name: 'Owner' })

async function connect(fetch: Fetch = linkedin) {
  const start = startLinkedinConnect(env)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!
  const request = new Request(
    `https://gtm.example/api/connect/linkedin/callback?code=abc&state=${state}`,
    { headers: { cookie: `${LINKEDIN_STATE_COOKIE}=${state}` } },
  )
  return finishLinkedinConnect(request, { env, fetch })
}

/** LinkedIn as seen by the publisher: the member read answers, the post answers `post`. */
function api(post: () => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init })
    return url.endsWith('/v2/userinfo') ? Response.json({ sub: 'member123' }) : post()
  }
  return { calls, fetch }
}

const card = { id: 'c1', title: null, body: 'Hello from LoopGTM', media: [], attempt: 1 }
const failure = (fetch: Fetch) => linkedinPublisher({ env, fetch })(card).catch((e: unknown) => e)

describe('connecting LinkedIn', () => {
  it('asks to post as the member, and only that', () => {
    const url = new URL(startLinkedinConnect(env).headers.get('location')!)
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization')
    expect(url.searchParams.get('scope')).toBe('openid profile w_member_social')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://gtm.example/api/connect/linkedin/callback',
    )
  })

  it('keeps the token in a 0600 LoopZero credential file, never in the answer', async () => {
    const res = await connect()
    expect(res.headers.get('location')).toBe('/setup?linkedin=connected')
    expect(readAuthFile(LINKEDIN_STORE, env)).toMatchObject({
      provider: 'linkedin',
      api_key: 'tok',
    })
    expect(statSync(authFilePath(LINKEDIN_STORE, env)).mode & 0o777).toBe(0o600)
  })

  it('refuses a callback whose state does not match the cookie', async () => {
    const request = new Request(
      'https://gtm.example/api/connect/linkedin/callback?code=abc&state=x',
      { headers: { cookie: `${LINKEDIN_STATE_COOKIE}=y` } },
    )
    const res = await finishLinkedinConnect(request, { env, fetch: vi.fn() })
    expect(res.headers.get('location')).toBe('/setup?linkedin=state')
    expect(readAuthFile(LINKEDIN_STORE, env)).toBeUndefined()
  })
})

describe('publishing on LinkedIn', () => {
  it('posts the text as the member and returns the post address', async () => {
    await connect()
    const { calls, fetch } = api(
      () => new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:777' } }),
    )
    expect(await linkedinPublisher({ env, fetch })(card)).toEqual({
      externalUrl: 'https://www.linkedin.com/feed/update/urn:li:share:777/',
    })
    const post = calls.find((c) => c.url === 'https://api.linkedin.com/rest/posts')!
    const headers = new Headers(post.init!.headers)
    expect(headers.get('authorization')).toBe('Bearer tok')
    expect(headers.get('linkedin-version')).toMatch(/^\d{6}$/)
    expect(JSON.parse(String(post.init!.body))).toMatchObject({
      author: 'urn:li:person:member123',
      commentary: 'Hello from LoopGTM',
      visibility: 'PUBLIC',
      lifecycleState: 'PUBLISHED',
    })
  })

  it('says nothing was created on a refusal, and retries only a rate limit', async () => {
    await connect()
    const limited = await failure(api(() => new Response('{}', { status: 429 })).fetch)
    expect(limited).toBeInstanceOf(PublishError)
    expect(limited).toMatchObject({ created: false, retryable: true })
    expect(await failure(api(() => new Response('{}', { status: 422 })).fetch)).toMatchObject({
      created: false,
      retryable: false,
    })
  })

  it('asks to connect again when LinkedIn refuses the token, without retrying', async () => {
    await connect()
    const expired: Fetch = async () => new Response('{}', { status: 401 })
    const error = await failure(expired)
    expect(error).toMatchObject({ created: false, retryable: false })
    expect((error as Error).message).toContain('connect LinkedIn again')
  })

  it('cannot say whether a post went out after a server error or a timeout', async () => {
    await connect()
    expect(await failure(api(() => new Response('', { status: 502 })).fetch)).toMatchObject({
      created: 'unknown',
    })
    const dropped = api(() => {
      throw new Error('socket hang up')
    })
    expect(await failure(dropped.fetch)).toMatchObject({ created: 'unknown' })
  })

  it('refuses before any call when LinkedIn was never connected', async () => {
    const fetch = vi.fn()
    expect(await failure(fetch)).toMatchObject({ created: false, retryable: false })
    expect(fetch).not.toHaveBeenCalled()
  })
})

/** LinkedIn with the images API: each upload gets its own image URN, the post answers `post`. */
function withImages(opts: {
  post?: () => Response
  upload?: (n: number) => Response
  initialize?: () => Response
}) {
  const calls: { url: string; init?: RequestInit }[] = []
  let images = 0
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, init })
    if (url.endsWith('/v2/userinfo')) return Response.json({ sub: 'member123' })
    if (url === 'https://api.linkedin.com/rest/images?action=initializeUpload') {
      if (opts.initialize) return opts.initialize()
      images++
      return Response.json({
        value: { uploadUrl: `https://upload.example/${images}`, image: `urn:li:image:${images}` },
      })
    }
    if (url.startsWith('https://upload.example/')) {
      const n = Number(url.split('/').pop())
      return opts.upload ? opts.upload(n) : new Response(null, { status: 201 })
    }
    return (
      opts.post ??
      (() => new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } }))
    )()
  }
  return { calls, fetch }
}

const png = async () => {
  const sharp = (await import('sharp')).default
  return new Uint8Array(
    await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } })
      .webp()
      .toBuffer(),
  )
}
const withMedia = (n: number) => ({
  ...card,
  media: Array.from({ length: n }, (_, i) => ({
    url: `/api/images/${i + 1}`,
    alt: `Slide ${i + 1}`,
  })),
})

describe('publishing images on LinkedIn', () => {
  it('uploads one image as PNG and posts it with its alt text', async () => {
    await connect()
    const { calls, fetch } = withImages({})
    const loaded: string[] = []
    const image = async (url: string) => {
      loaded.push(url)
      return png()
    }
    expect(await linkedinPublisher({ env, fetch, image })(withMedia(1))).toEqual({
      externalUrl: 'https://www.linkedin.com/feed/update/urn:li:share:9/',
    })
    expect(loaded).toEqual(['/api/images/1'])
    const init = calls.find((c) => c.url.includes('initializeUpload'))!
    expect(JSON.parse(String(init.init!.body))).toEqual({
      initializeUploadRequest: { owner: 'urn:li:person:member123' },
    })
    const upload = calls.find((c) => c.url === 'https://upload.example/1')!
    expect(upload.init!.method).toBe('PUT')
    expect(new Headers(upload.init!.headers).get('authorization')).toBe('Bearer tok')
    const bytes = new Uint8Array(upload.init!.body as ArrayBuffer)
    expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    const post = calls.find((c) => c.url === 'https://api.linkedin.com/rest/posts')!
    expect(JSON.parse(String(post.init!.body)).content).toEqual({
      media: { id: 'urn:li:image:1', altText: 'Slide 1' },
    })
  })

  it('posts two or more images as one multi-image post, in order', async () => {
    await connect()
    const { calls, fetch } = withImages({})
    await linkedinPublisher({ env, fetch, image: png })(withMedia(3))
    const post = calls.find((c) => c.url === 'https://api.linkedin.com/rest/posts')!
    expect(JSON.parse(String(post.init!.body)).content).toEqual({
      multiImage: {
        images: [1, 2, 3].map((n) => ({ id: `urn:li:image:${n}`, altText: `Slide ${n}` })),
      },
    })
  })

  it('says nothing was created when an upload fails, and never posts the text alone', async () => {
    await connect()
    const { calls, fetch } = withImages({ upload: () => new Response('down', { status: 503 }) })
    const error = await linkedinPublisher({ env, fetch, image: png })(withMedia(2)).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({ created: false, retryable: true })
    expect((error as Error).message).toContain('LinkedIn did not take image 1 of 2')
    expect(calls.some((c) => c.url === 'https://api.linkedin.com/rest/posts')).toBe(false)
  })

  it('allows the one retry when LinkedIn refuses a post with images it may still be processing', async () => {
    await connect()
    const { fetch } = withImages({ post: () => new Response('{}', { status: 422 }) })
    const error = await linkedinPublisher({ env, fetch, image: png })(withMedia(1)).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({ created: false, retryable: true })
  })

  it('refuses more than 20 images before calling LinkedIn', async () => {
    await connect()
    const { calls, fetch } = withImages({})
    const error = await linkedinPublisher({ env, fetch, image: png })(withMedia(21)).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({ created: false, retryable: false })
    expect((error as Error).message).toBe(
      'A LinkedIn post takes at most 20 images, this card has 21',
    )
    expect(calls.filter((c) => !c.url.endsWith('/v2/userinfo'))).toHaveLength(0)
  })

  it('refuses a video before calling LinkedIn: the API path posts images only', async () => {
    await connect()
    const { calls, fetch } = withImages({})
    const card = {
      ...withMedia(0),
      media: [
        {
          url: '/api/projects/00000000-0000-4000-8000-0000000000bb/videos/00000000-0000-4000-8000-0000000000aa?ratio=1:1',
          alt: 'Demo',
        },
      ],
    }

    const error = await linkedinPublisher({ env, fetch, image: png })(card).catch((e: unknown) => e)

    expect(error).toMatchObject({ created: false, retryable: false })
    expect((error as Error).message).toContain('video')
    expect(calls.filter((c) => !c.url.endsWith('/v2/userinfo'))).toHaveLength(0)
  })
})
