import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { persistOAuthTokens } from 'loopzero-agents/auth'
import { describe, expect, it, vi } from 'vitest'

import {
  finishGoogleConnect,
  GOOGLE_STATE_COOKIE,
  googleAccessToken,
  googleConfig,
  googleConnected,
  GoogleNotConnectedError,
  GOOGLE_STORE,
  startGoogleConnect,
} from './oauth'

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'loopgtm-google-'))
  const env = {
    GOOGLE_OAUTH_CLIENT_ID: 'gid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gsecret',
    LOOPGTM_DOMAIN: 'gtm.example.com',
    LOOPZERO_AUTH_HOME: home,
  }
  return { env, home }
}

const callback = (query: string, cookie?: string) =>
  new Request(`https://gtm.example.com/api/connect/google/callback?${query}`, {
    headers: cookie ? { cookie } : {},
  })

function tokenEndpoint(answers: Record<string, unknown>[]) {
  const calls: Record<string, string>[] = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('https://oauth2.googleapis.com/token')
    calls.push(Object.fromEntries(new URLSearchParams(String(init?.body))))
    return Response.json(answers.shift() ?? { error: 'no more answers' })
  })
  return { fetch, calls }
}

describe('connecting Google', () => {
  it('names the missing variables and builds the callback on the domain', () => {
    expect(googleConfig({})).toEqual({
      missing: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    })
    expect(googleConfig(setup().env)).toMatchObject({
      config: { redirectUri: 'https://gtm.example.com/api/connect/google/callback' },
    })
  })

  it('asks Google for Search Console, Analytics and Google Ads, offline access and a state kept in a cookie', () => {
    const res = startGoogleConnect(setup().env)
    expect(res.status).toBe(302)
    const to = new URL(res.headers.get('location')!)
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(to.searchParams.get('scope')).toBe(
      'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/adwords',
    )
    expect(to.searchParams.get('access_type')).toBe('offline')
    expect(to.searchParams.get('prompt')).toBe('consent')
    expect(res.headers.getSetCookie()[0]).toContain(
      `${GOOGLE_STATE_COOKIE}=${to.searchParams.get('state')}`,
    )
  })

  it('keeps the tokens in the LoopZero credential file with mode 0600, not in the database', async () => {
    const { env, home } = setup()
    const { fetch, calls } = tokenEndpoint([
      { access_token: 'ya29.a', refresh_token: '1//r', expires_in: 3599 },
    ])
    const res = await finishGoogleConnect(
      callback('code=c&state=st', `${GOOGLE_STATE_COOKIE}=st`),
      { env, fetch, now: () => 1_000 },
    )
    expect(res.headers.get('location')).toBe('/analytics?google=connected')
    expect(calls[0]).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c',
      client_id: 'gid',
      client_secret: 'gsecret',
      redirect_uri: 'https://gtm.example.com/api/connect/google/callback',
    })
    expect(googleConnected(env)).toBe(true)
    const file = join(home, 'google.json')
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('refuses a state that does not match, without calling Google', async () => {
    const { env } = setup()
    const { fetch } = tokenEndpoint([])
    const res = await finishGoogleConnect(callback('code=c&state=st', `${GOOGLE_STATE_COOKIE}=x`), {
      env,
      fetch,
    })
    expect(res.headers.get('location')).toBe('/analytics?google=state')
    expect(fetch).not.toHaveBeenCalled()
    expect(googleConnected(env)).toBe(false)
  })

  it('reports Google refusing to give a refresh token', async () => {
    const { env } = setup()
    const { fetch } = tokenEndpoint([{ access_token: 'ya29.a', expires_in: 3599 }])
    const res = await finishGoogleConnect(
      callback('code=c&state=st', `${GOOGLE_STATE_COOKIE}=st`),
      { env, fetch },
    )
    expect(res.headers.get('location')).toBe('/analytics?google=failed')
    expect(googleConnected(env)).toBe(false)
  })
})

describe('the Google access token', () => {
  async function connected(now: number) {
    const s = setup()
    const { fetch } = tokenEndpoint([
      { access_token: 'ya29.first', refresh_token: '1//r', expires_in: 3600 },
    ])
    await finishGoogleConnect(callback('code=c&state=st', `${GOOGLE_STATE_COOKIE}=st`), {
      env: s.env,
      fetch,
      now: () => now,
    })
    return s
  }

  it('is the stored one while it is fresh', async () => {
    const { env } = await connected(0)
    const { fetch } = tokenEndpoint([])
    expect(await googleAccessToken({ env, fetch, now: () => 60_000 })).toBe('ya29.first')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('is refreshed with the client secret when it is about to expire, keeping the refresh token', async () => {
    const { env } = await connected(0)
    const { fetch, calls } = tokenEndpoint([
      { access_token: 'ya29.second', expires_in: 3600 },
      { access_token: 'ya29.third', expires_in: 3600 },
    ])
    expect(await googleAccessToken({ env, fetch, now: () => 3_590_000 })).toBe('ya29.second')
    expect(calls[0]).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: '1//r',
      client_id: 'gid',
      client_secret: 'gsecret',
    })
    expect(await googleAccessToken({ env, fetch, now: () => 7_190_000 })).toBe('ya29.third')
    expect(calls[1]).toMatchObject({ refresh_token: '1//r' })
  })

  it('says Google is not connected when there is no credential', async () => {
    await expect(googleAccessToken({ env: setup().env })).rejects.toBeInstanceOf(
      GoogleNotConnectedError,
    )
  })

  it('says Google is not connected when the expired credential has no refresh token', async () => {
    const { env } = setup()
    persistOAuthTokens('google', { access: 'ya29.only', expires: 3_600_000 }, GOOGLE_STORE, env)
    const { fetch } = tokenEndpoint([])

    const answer = googleAccessToken({ env, fetch, now: () => 7_200_000 })

    await expect(answer).rejects.toBeInstanceOf(GoogleNotConnectedError)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('names what Google answered when the refresh fails, without the token', async () => {
    const { env } = await connected(0)
    const { fetch } = tokenEndpoint([{ error: 'invalid_grant' }])
    const error = await googleAccessToken({ env, fetch, now: () => 4_000_000 }).catch((e) => e)
    expect(String(error)).toContain('invalid_grant')
    expect(String(error)).not.toContain('1//r')
  })
})
