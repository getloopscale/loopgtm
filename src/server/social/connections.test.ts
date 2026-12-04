import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { writeCredential } from 'loopzero-agents/auth'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { publisherFor } from '../queue/publishers'

import { connections } from './connections'
import { LINKEDIN_STORE } from './linkedin'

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

  it('gives approved LinkedIn cards a publisher', () => {
    expect(publisherFor('linkedin')).toBeTypeOf('function')
  })
})
