// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/panel/session.test.ts. See NOTICE.

import { randomBytes } from 'node:crypto'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  logoutHeaders,
  memberFromNodeRequest,
  memberSessionHeaders,
  ownerFromNodeRequest,
  ownerSessionHeaders,
  profileFromNodeRequest,
  tokenMatches,
} from './session'

const TOKEN = 't'.repeat(40)
const SECRET = 's'.repeat(40)
const env = { LOOPGTM_PANEL_SECRET: SECRET }

/** The owner's cookie, as the GitHub callback issues it for an account on the allow list. */
async function ownerCookie(e: NodeJS.ProcessEnv = env) {
  const headers = await ownerSessionHeaders(e)
  if (!headers) throw new Error('no session secret')
  return headers
}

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

describe('the owner cookie', () => {
  it('signs the owner in, and is HttpOnly', async () => {
    const headers = await ownerCookie()
    const cookie = cookieOf(headers)
    expect(cookie).toMatch(/^loopgtm_panel=/)
    expect(headers.get('set-cookie')).toMatch(/HttpOnly/i)
    expect(await ownerFromNodeRequest(nodeRequest(cookie), env)).toBe(true)
  })

  it('lasts one week', async () => {
    expect((await ownerCookie()).get('set-cookie')).toMatch(/(^|;\s*)Max-Age=604800(;|$)/i)
  })

  describe('in production', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('is Secure', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      // In production LoopZero refuses a secret that does not look generated.
      const headers = await ownerCookie({ LOOPGTM_PANEL_SECRET: randomBytes(24).toString('hex') })
      expect(headers.get('set-cookie')).toMatch(/(^|;\s*)Secure(;|$)/i)
    })
  })

  it('is not issued without a secret long enough to seal it', async () => {
    expect(await ownerSessionHeaders({})).toBeUndefined()
    expect(await ownerSessionHeaders({ LOOPGTM_PANEL_SECRET: 'short' })).toBeUndefined()
  })
})

describe('the owner session', () => {
  it('is not valid without a cookie, with a forged one, or with another secret', async () => {
    expect(await ownerFromNodeRequest(nodeRequest(''), env)).toBe(false)
    expect(await ownerFromNodeRequest(nodeRequest('loopgtm_panel=forged'), env)).toBe(false)

    const cookie = cookieOf(await ownerCookie())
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
    expect(await memberFromNodeRequest(nodeRequest(cookieOf(await ownerCookie())), env)).toBeNull()
    expect(await memberFromNodeRequest(nodeRequest('loopgtm_panel=forged'), env)).toBeNull()
  })
})

describe('the profile in a session', () => {
  const profile = { name: 'Ada Lovelace', picture: 'https://lh3.googleusercontent.com/a/photo' }

  it('keeps the name and photo of the owner who signed in', async () => {
    const cookie = cookieOf((await ownerSessionHeaders(env, profile))!)
    expect(await profileFromNodeRequest(nodeRequest(cookie), env)).toEqual(profile)
  })

  it('keeps the name and photo of a member who signed in', async () => {
    const cookie = cookieOf((await memberSessionHeaders('octo-cat', env, profile))!)
    expect(await profileFromNodeRequest(nodeRequest(cookie), env)).toEqual(profile)
  })

  it('has no profile for a session issued without one, or for no session', async () => {
    expect(await profileFromNodeRequest(nodeRequest(cookieOf(await ownerCookie())), env)).toBeNull()
    expect(await profileFromNodeRequest(nodeRequest(''), env)).toBeNull()
  })
})
