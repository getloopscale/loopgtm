import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { authFilePath, persistOAuthTokens, readStoredOAuth } from 'loopzero-agents/auth'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  finishTiktokConnect,
  startTiktokConnect,
  TIKTOK_STATE_COOKIE,
  tiktokAccessToken,
  tiktokAccounts,
  tiktokStoreOf,
} from './tiktok'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
type Call = { url: string; init?: RequestInit }

const NOW = Date.parse('2026-12-17T12:00:00Z')
const TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/'
let home: string
let env: NodeJS.ProcessEnv
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'tiktok-'))
  env = {
    TIKTOK_CLIENT_KEY: 'key',
    TIKTOK_CLIENT_SECRET: 'secret',
    LOOPGTM_DOMAIN: 'gtm.example',
    LOOPZERO_AUTH_HOME: home,
  }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const form = (call: Call) => Object.fromEntries(new URLSearchParams(String(call.init?.body)))
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!

/** TikTok as it answers a code trade, the user info call and a refresh. */
function tiktok(
  calls: Call[],
  over: { scope?: string; username?: string; openId?: string; access?: string } = {},
): Fetch {
  return async (url, init) => {
    calls.push({ url, init })
    if (url === TOKEN_URL) {
      return Response.json({
        access_token: over.access ?? 'access-1',
        refresh_token: `${over.access ?? 'access-1'}-refresh`,
        expires_in: 86_400,
        refresh_expires_in: 15_552_000,
        open_id: over.openId ?? 'open-1',
        scope: over.scope ?? 'user.info.basic,user.info.profile,video.upload',
        token_type: 'Bearer',
      })
    }
    return Response.json({
      data: {
        user: {
          open_id: over.openId ?? 'open-1',
          username: over.username ?? 'getloopscale',
          display_name: 'LoopScale',
        },
      },
      error: { code: 'ok', message: '', log_id: 'l' },
    })
  }
}

async function connectAs(
  fetch: Fetch,
  query: (state: string) => string = (state) => `code=abc&state=${state}&scopes=x`,
) {
  const start = startTiktokConnect(env)
  const pair = cookieOf(start)
  return finishTiktokConnect(
    new Request(`https://gtm.example/api/connect/tiktok/callback?${query(pair)}`, {
      headers: { cookie: `${TIKTOK_STATE_COOKIE}=${pair}` },
    }),
    { env, fetch, now: () => NOW },
  )
}

describe('connecting a TikTok account', () => {
  it('sends the owner to TikTok with the app key, the scopes to upload, and a state cookie', () => {
    const start = startTiktokConnect(env)

    const to = new URL(start.headers.get('location')!)
    expect(to.origin + to.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/')
    expect(to.searchParams.get('client_key')).toBe('key')
    expect(to.searchParams.get('response_type')).toBe('code')
    expect(to.searchParams.get('redirect_uri')).toBe(
      'https://gtm.example/api/connect/tiktok/callback',
    )
    expect(to.searchParams.get('scope')).toBe('user.info.basic,user.info.profile,video.upload')
    expect(to.searchParams.get('state')).toBe(cookieOf(start))
    expect(start.headers.get('set-cookie')).toContain('Path=/api/connect/tiktok/callback')
  })

  it('asks for direct posting too once the app may post directly', () => {
    const start = startTiktokConnect({ ...env, TIKTOK_DIRECT_POST: '1' })

    const scope = new URL(start.headers.get('location')!).searchParams.get('scope')
    expect(scope).toBe('user.info.basic,user.info.profile,video.upload,video.publish')
  })

  it('uses the sandbox keys while the app waits for TikTok review', () => {
    const sandbox = {
      ...env,
      TIKTOK_SANDBOX: '1',
      TIKTOK_SANDBOX_CLIENT_KEY: 'sandbox-key',
      TIKTOK_SANDBOX_CLIENT_SECRET: 'sandbox-secret',
    }

    const start = startTiktokConnect(sandbox)

    expect(new URL(start.headers.get('location')!).searchParams.get('client_key')).toBe(
      'sandbox-key',
    )
  })

  it('trades the code with the sandbox secret in sandbox mode', async () => {
    const calls: Call[] = []
    env = {
      ...env,
      TIKTOK_SANDBOX: '1',
      TIKTOK_SANDBOX_CLIENT_KEY: 'sandbox-key',
      TIKTOK_SANDBOX_CLIENT_SECRET: 'sandbox-secret',
    }

    await connectAs(tiktok(calls))

    expect(form(calls[0]!)).toMatchObject({
      client_key: 'sandbox-key',
      client_secret: 'sandbox-secret',
    })
  })

  it('names the sandbox keys when sandbox mode is on and they are missing', async () => {
    const start = startTiktokConnect({ ...env, TIKTOK_SANDBOX: '1' })

    expect(start.status).toBe(503)
    expect(await start.json()).toMatchObject({
      missing: ['TIKTOK_SANDBOX_CLIENT_KEY', 'TIKTOK_SANDBOX_CLIENT_SECRET'],
    })
  })

  it('says the app keys are missing instead of sending the owner away', async () => {
    const start = startTiktokConnect({ LOOPGTM_DOMAIN: 'gtm.example' })

    expect(start.status).toBe(503)
    expect(await start.json()).toMatchObject({
      error: 'tiktok_not_configured',
      missing: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
    })
  })

  it('trades the code with the app secret and keeps the tokens 0600 under the account name', async () => {
    const calls: Call[] = []

    const done = await connectAs(tiktok(calls))

    expect(done.headers.get('location')).toBe('/setup?tiktok=connected')
    expect(calls[0]!.url).toBe(TOKEN_URL)
    expect(form(calls[0]!)).toEqual({
      client_key: 'key',
      client_secret: 'secret',
      code: 'abc',
      grant_type: 'authorization_code',
      redirect_uri: 'https://gtm.example/api/connect/tiktok/callback',
    })
    expect(new Headers(calls[1]!.init?.headers).get('authorization')).toBe('Bearer access-1')
    expect(calls[1]!.url).toContain('https://open.tiktokapis.com/v2/user/info/?fields=')
    const store = tiktokStoreOf('getloopscale')
    expect(readStoredOAuth(store, env)).toMatchObject({
      access: 'access-1',
      refresh: 'access-1-refresh',
      expires: NOW + 86_400_000,
      account_id: 'open-1',
    })
    expect(statSync(authFilePath(store, env)).mode & 0o777).toBe(0o600)
    expect(tiktokAccounts(env)).toEqual(['getloopscale'])
  })

  it('keeps each account beside the other, so the English and the Portuguese ones both post', async () => {
    await connectAs(tiktok([], { username: 'getloopscale', openId: 'open-1', access: 'en' }))
    await connectAs(tiktok([], { username: 'getloopscale.br', openId: 'open-2', access: 'br' }))

    expect(tiktokAccounts(env)).toEqual(['getloopscale', 'getloopscale.br'])
    expect(readStoredOAuth(tiktokStoreOf('getloopscale.br'), env)?.access).toBe('br')
    expect(readStoredOAuth(tiktokStoreOf('getloopscale'), env)?.access).toBe('en')
  })

  it('refuses a connection that did not grant the upload, and keeps nothing', async () => {
    const done = await connectAs(tiktok([], { scope: 'user.info.basic,user.info.profile' }))

    expect(done.headers.get('location')).toBe('/setup?tiktok=failed')
    expect(tiktokAccounts(env)).toEqual([])
  })

  it('refuses a callback whose state does not match the cookie, and keeps nothing', async () => {
    const calls: Call[] = []

    const done = await connectAs(tiktok(calls), () => 'code=abc&state=forged')

    expect(done.headers.get('location')).toBe('/setup?tiktok=state')
    expect(calls).toEqual([])
    expect(tiktokAccounts(env)).toEqual([])
  })

  it('says the owner said no when TikTok comes back with an error', async () => {
    const done = await connectAs(tiktok([]), (state) => `error=access_denied&state=${state}`)

    expect(done.headers.get('location')).toBe('/setup?tiktok=denied')
  })
})

describe('the TikTok access token', () => {
  const stored = (over: { expires?: number } = {}) =>
    persistOAuthTokens(
      'tiktok',
      {
        access: 'old',
        refresh: 'refresh-1',
        expires: over.expires ?? NOW + 3_600_000,
        accountId: 'open-1',
      },
      tiktokStoreOf('getloopscale'),
      env,
    )

  it('is used as it is while it has time left', async () => {
    stored()
    const calls: Call[] = []

    const token = await tiktokAccessToken('getloopscale', {
      env,
      fetch: tiktok(calls),
      now: () => NOW,
    })

    expect(token).toBe('old')
    expect(calls).toEqual([])
  })

  it('is refreshed near expiry and the new refresh token replaces the old one, which no longer works', async () => {
    stored({ expires: NOW + 10_000 })
    const calls: Call[] = []

    const token = await tiktokAccessToken('getloopscale', {
      env,
      fetch: tiktok(calls, { access: 'new' }),
      now: () => NOW,
    })

    expect(token).toBe('new')
    expect(form(calls[0]!)).toEqual({
      client_key: 'key',
      client_secret: 'secret',
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
    })
    expect(readStoredOAuth(tiktokStoreOf('getloopscale'), env)).toMatchObject({
      access: 'new',
      refresh: 'new-refresh',
      account_id: 'open-1',
    })
  })

  it('refreshes once when two calls need it at the same time', async () => {
    stored({ expires: NOW + 10_000 })
    const calls: Call[] = []
    const deps = { env, fetch: tiktok(calls, { access: 'new' }), now: () => NOW }

    const both = await Promise.all([
      tiktokAccessToken('getloopscale', deps),
      tiktokAccessToken('getloopscale', deps),
    ])

    expect(both).toEqual(['new', 'new'])
    expect(calls).toHaveLength(1)
  })

  it('names the account that is not connected', async () => {
    await expect(tiktokAccessToken('getloopscale.br', { env })).rejects.toThrow(
      'The TikTok account @getloopscale.br is not connected',
    )
  })
})
