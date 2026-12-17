import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { persistOAuthTokens, writeCredential } from 'loopzero-agents/auth'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { publisherFor } from '../queue/publishers'

import { connections } from './connections'
import { LINKEDIN_STORE } from './linkedin'
import { tiktokStoreOf } from './tiktok'
import { X_STORE } from './x'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'connections-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('the social connections', () => {
  it('lists each platform with whether it is configured and connected', () => {
    const env = { LOOPZERO_AUTH_HOME: home, LINKEDIN_CLIENT_ID: 'a', LINKEDIN_CLIENT_SECRET: 'b' }
    expect(connections(env).find((c) => c.platform === 'linkedin')).toEqual({
      platform: 'linkedin',
      configured: true,
      connected: false,
      connectPath: '/api/connect/linkedin',
    })
    writeCredential({ provider: 'linkedin', apiKey: 'tok' }, LINKEDIN_STORE, env)
    expect(connections(env).find((c) => c.platform === 'linkedin')?.connected).toBe(true)
  })

  it('says a platform without its app keys is not configured', () => {
    expect(
      connections({ LOOPZERO_AUTH_HOME: home }).find((c) => c.platform === 'linkedin'),
    ).toMatchObject({
      configured: false,
      connected: false,
    })
  })

  it('lists X as connected once its tokens are stored', () => {
    const env = { LOOPZERO_AUTH_HOME: home, X_CLIENT_ID: 'a', X_CLIENT_SECRET: 'b' }
    expect(connections(env).find((c) => c.platform === 'x')).toEqual({
      platform: 'x',
      configured: true,
      connected: false,
      connectPath: '/api/connect/x',
    })
    persistOAuthTokens(
      'x',
      { access: 'a', refresh: 'r', expires: 1, accountId: '42' },
      X_STORE,
      env,
    )
    expect(connections(env).find((c) => c.platform === 'x')?.connected).toBe(true)
  })

  it('lists TikTok as connected once one of its accounts has tokens stored', () => {
    const env = { LOOPZERO_AUTH_HOME: home, TIKTOK_CLIENT_KEY: 'a', TIKTOK_CLIENT_SECRET: 'b' }
    expect(connections(env).find((c) => c.platform === 'tiktok')).toEqual({
      platform: 'tiktok',
      configured: true,
      connected: false,
      connectPath: '/api/connect/tiktok',
    })
    persistOAuthTokens(
      'tiktok',
      { access: 'a', refresh: 'r', expires: 1, accountId: 'open-1' },
      tiktokStoreOf('getloopscale'),
      env,
    )
    expect(connections(env).find((c) => c.platform === 'tiktok')?.connected).toBe(true)
  })

  it('gives approved LinkedIn and X cards a publisher', () => {
    expect(publisherFor('linkedin')).toBeTypeOf('function')
    expect(publisherFor('x')).toBeTypeOf('function')
  })
})
