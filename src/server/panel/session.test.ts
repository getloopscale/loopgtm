// Adapted from getloopscale/aifactory (Apache-2.0), src/server/panel/session.test.ts. See NOTICE.

import { randomBytes } from 'node:crypto'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  login,
  logoutHeaders,
  memberFromNodeRequest,
  memberSessionHeaders,
  ownerFromNodeRequest,
  tokenMatches,
} from './session'

const TOKEN = 't'.repeat(40)
const SECRET = 's'.repeat(40)
const env = { LOOPGTM_PANEL_TOKEN: TOKEN, LOOPGTM_PANEL_SECRET: SECRET }

const cookieOf = (headers: Headers) => (headers.get('set-cookie') ?? '').split(';')[0]
const nodeRequest = (cookie: string) => ({ headers: { cookie } }) as never

describe('tokenMatches', () => {
  it('accepts the token and nothing else', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true)
    expect(tokenMatches(`${TOKEN}x`, TOKEN)).toBe(false)
    expect(tokenMatches('', TOKEN)).toBe(false)
  })

  it('accepts nothing when the expected token is missing or too short to be one', () => {
    expect(tokenMatches('', undefined)).toBe(false)
    expect(tokenMatches('short', 'short')).toBe(false)
  })
})

describe('login', () => {
  it('issues a session cookie for the right token, and that cookie signs the owner in', async () => {
    const outcome = await login(TOKEN, 'client-ok', env)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const cookie = cookieOf(outcome.headers)
    expect(cookie).toMatch(/^loopgtm_panel=/)
    expect(outcome.headers.get('set-cookie')).toMatch(/HttpOnly/i)
    expect(await ownerFromNodeRequest(nodeRequest(cookie), env)).toBe(true)
  })

  it('issues a cookie that lasts one week', async () => {
    const outcome = await login(TOKEN, 'client-week', env)
    if (!outcome.ok) throw new Error('login failed')
    expect(outcome.headers.get('set-cookie')).toMatch(/(^|;\s*)Max-Age=604800(;|$)/i)
  })

  describe('in production', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('issues the cookie with Secure', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      // In production LoopZero refuses a secret that does not look generated.
      const secret = randomBytes(24).toString('hex')
      const outcome = await login(TOKEN, 'client-production', {
        ...env,
        LOOPGTM_PANEL_SECRET: secret,
      })
      if (!outcome.ok) throw new Error('login failed')
      expect(outcome.headers.get('set-cookie')).toMatch(/(^|;\s*)Secure(;|$)/i)
    })
  })

  it('refuses a wrong token, and refuses wrong ones with 429 after five', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) {
      const outcome = await login('wrong', 'client-bad', env)
      statuses.push(outcome.ok ? 200 : outcome.status)
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429])
    // Another client is not affected.
    expect(await login('wrong', 'client-other', env)).toMatchObject({ status: 401 })
  })

  it('lets the right token sign in after five wrong ones', async () => {
    for (let i = 0; i < 5; i++) await login('wrong', 'client-owner', env)
    const outcome = await login(TOKEN, 'client-owner', env)
    if (!outcome.ok) throw new Error(`login refused: ${outcome.status}`)
    expect(await ownerFromNodeRequest(nodeRequest(cookieOf(outcome.headers)), env)).toBe(true)
    // A sign-in clears the count, so a later slip is a plain 401.
    expect(await login('wrong', 'client-owner', env)).toMatchObject({ status: 401 })
  })

  it('says it is not configured instead of letting anyone in', async () => {
    expect(await login(TOKEN, 'c', {})).toMatchObject({ ok: false, status: 503 })
    expect(await login(TOKEN, 'c', { LOOPGTM_PANEL_TOKEN: TOKEN })).toMatchObject({ status: 503 })
    expect(await login(TOKEN, 'c', { ...env, LOOPGTM_PANEL_SECRET: 'short' })).toMatchObject({
      status: 503,
    })
  })
})

describe('the owner session', () => {
  it('is not valid without a cookie, with a forged one, or with another secret', async () => {
    expect(await ownerFromNodeRequest(nodeRequest(''), env)).toBe(false)
    expect(await ownerFromNodeRequest(nodeRequest('loopgtm_panel=forged'), env)).toBe(false)

    const outcome = await login(TOKEN, 'client-secret', env)
    if (!outcome.ok) throw new Error('login failed')
    const cookie = cookieOf(outcome.headers)
    expect(
      await ownerFromNodeRequest(nodeRequest(cookie), {
        ...env,
        LOOPGTM_PANEL_SECRET: 'x'.repeat(40),
      }),
    ).toBe(false)
    expect(await ownerFromNodeRequest(nodeRequest(cookie), {})).toBe(false)
  })

  it('is cleared by logging out', () => {
    expect(logoutHeaders(env).get('set-cookie')).toMatch(/loopgtm_panel=;|Max-Age=0|Expires=/i)
  })
})

describe('a team member session', () => {
  it('signs a member in as that GitHub login, never as the owner', async () => {
    const headers = await memberSessionHeaders('Octo-Cat', env)
    const cookie = cookieOf(headers!)
    expect(await memberFromNodeRequest(nodeRequest(cookie), env)).toBe('octo-cat')
    expect(await ownerFromNodeRequest(nodeRequest(cookie), env)).toBe(false)
  })

  it('reads no member from the owner cookie or a forged one', async () => {
    const outcome = await login(TOKEN, 'client-member', env)
    if (!outcome.ok) throw new Error('login failed')
    expect(await memberFromNodeRequest(nodeRequest(cookieOf(outcome.headers)), env)).toBeNull()
    expect(await memberFromNodeRequest(nodeRequest('loopgtm_panel=forged'), env)).toBeNull()
  })
})
