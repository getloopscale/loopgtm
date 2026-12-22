import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { persistOAuthTokens } from 'loopzero-agents/auth'
import { describe, expect, it, vi } from 'vitest'

import { GOOGLE_STORE } from './oauth'
import { googleStatus } from './status'

const NOW = 1_800_000_000_000

function env(connected: boolean) {
  const home = mkdtempSync(join(tmpdir(), 'loopgtm-google-status-'))
  const vars = {
    GOOGLE_OAUTH_CLIENT_ID: 'gid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gsecret',
    LOOPZERO_AUTH_HOME: home,
  }
  if (connected) {
    persistOAuthTokens(
      'google',
      { access: 'tok', refresh: 'ref', expires: NOW + 3_600_000 },
      GOOGLE_STORE,
      vars,
    )
  }
  return vars
}

const tokenInfo = (scope: string) =>
  vi.fn(async (url: string) => {
    expect(url).toBe('https://oauth2.googleapis.com/tokeninfo?access_token=tok')
    return Response.json({ scope })
  })

describe('the Google connection on Setup', () => {
  it('names the missing keys when the OAuth client is not configured', async () => {
    expect(await googleStatus({ env: {} })).toEqual({
      state: 'not_configured',
      missing: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    })
  })

  it('offers to connect when nothing is stored', async () => {
    expect(await googleStatus({ env: env(false) })).toEqual({
      state: 'not_connected',
      connectPath: '/api/connect/google',
    })
  })

  it('lists which permissions the stored sign in grants, from Google itself', async () => {
    const status = await googleStatus({
      env: env(true),
      now: () => NOW,
      fetch: tokenInfo(
        'https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/analytics.readonly',
      ),
    })
    expect(status).toEqual({
      state: 'connected',
      connectPath: '/api/connect/google',
      permissions: { searchConsole: true, analytics: true, ads: false },
    })
  })

  it('shows Search Console as missing for a sign in made with the old read only scope', async () => {
    const status = await googleStatus({
      env: env(true),
      now: () => NOW,
      fetch: tokenInfo(
        'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly',
      ),
    })
    expect(status).toMatchObject({ permissions: { searchConsole: false, analytics: true } })
  })

  it('reports every permission once the sign in includes Google Ads', async () => {
    const status = await googleStatus({
      env: env(true),
      now: () => NOW,
      fetch: tokenInfo(
        'https://www.googleapis.com/auth/adwords https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/analytics.readonly',
      ),
    })
    expect(status).toMatchObject({
      state: 'connected',
      permissions: { searchConsole: true, analytics: true, ads: true },
    })
  })

  it('still offers to connect again when Google cannot be asked', async () => {
    const status = await googleStatus({
      env: env(true),
      now: () => NOW,
      fetch: vi.fn(async () => Response.json({ error: 'invalid_token' }, { status: 400 })),
    })
    expect(status).toEqual({
      state: 'failed',
      connectPath: '/api/connect/google',
      error: 'Google token info failed (400): invalid_token',
    })
  })
})
