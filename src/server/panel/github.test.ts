import { describe, expect, it, vi } from 'vitest'

import { finishGithubLogin, githubConfig, startGithubLogin, STATE_COOKIE } from './github'
import { COOKIE } from './session'

const env = {
  GITHUB_OAUTH_CLIENT_ID: 'client-id',
  GITHUB_OAUTH_CLIENT_SECRET: 'client-secret',
  GITHUB_ALLOWED_LOGINS: 'Owner, other',
  LOOPGTM_DOMAIN: 'gtm.example.com',
  LOOPGTM_PANEL_SECRET: 's'.repeat(40),
}

function github(login: string | null, opts: { tokenError?: string } = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url === 'https://github.com/login/oauth/access_token') {
      const body = JSON.parse(String(init?.body)) as Record<string, string>
      expect(body).toMatchObject({
        client_id: 'client-id',
        client_secret: 'client-secret',
        code: 'the-code',
      })
      return Response.json(opts.tokenError ? { error: opts.tokenError } : { access_token: 'gho_x' })
    }
    if (url === 'https://api.github.com/user') {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer gho_x')
      return Response.json({
        login,
        name: 'Octo Owner',
        avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4',
      })
    }
    return new Response('no route', { status: 404 })
  })
}

const callback = (query: string, cookie?: string) =>
  new Request(`https://gtm.example.com/api/auth/github/callback?${query}`, {
    headers: cookie ? { cookie } : {},
  })

const cookies = (res: Response) => res.headers.getSetCookie()
const location = (res: Response) => res.headers.get('location')

describe('the GitHub login', () => {
  it('names what is missing and builds the callback on the deployed domain', () => {
    expect(githubConfig({})).toEqual({
      missing: ['GITHUB_OAUTH_CLIENT_ID', 'GITHUB_OAUTH_CLIENT_SECRET', 'GITHUB_ALLOWED_LOGINS'],
    })
    expect(githubConfig(env)).toEqual({
      config: {
        clientId: 'client-id',
        clientSecret: 'client-secret',
        allowed: ['owner', 'other'],
        redirectUri: 'https://gtm.example.com/api/auth/github/callback',
      },
    })
    const local = { ...env, LOOPGTM_DOMAIN: undefined, PORT: '3517' }
    expect(githubConfig(local)).toMatchObject({
      config: { redirectUri: 'http://localhost:3517/api/auth/github/callback' },
    })
  })

  it('sends the browser to GitHub with a state it also keeps in a short cookie', () => {
    const res = startGithubLogin(env)
    expect(res.status).toBe(302)
    const to = new URL(location(res)!)
    expect(to.origin + to.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(to.searchParams.get('client_id')).toBe('client-id')
    expect(to.searchParams.get('redirect_uri')).toBe(
      'https://gtm.example.com/api/auth/github/callback',
    )
    expect(to.searchParams.get('scope')).toBe('read:user')
    expect(to.searchParams.get('allow_signup')).toBe('false')
    const state = to.searchParams.get('state')!
    expect(state.length).toBeGreaterThanOrEqual(32)
    const [cookie] = cookies(res)
    expect(cookie).toContain(`${STATE_COOKIE}=${state}`)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).toMatch(/Max-Age=600/)
  })

  it('answers 503 while GitHub is not configured', () => {
    expect(startGithubLogin({}).status).toBe(503)
  })

  it('signs in an allowed account, whatever the case of its login, and opens the app', async () => {
    const fetch = github('OWNER')
    const res = await finishGithubLogin(
      callback('code=the-code&state=abc', `${STATE_COOKIE}=abc`),
      {
        env,
        fetch,
      },
    )
    expect(location(res)).toBe('/')
    expect(cookies(res).some((c) => c.startsWith(`${COOKIE}=`) && !/Max-Age=0/.test(c))).toBe(true)
    expect(cookies(res).some((c) => c.startsWith(`${STATE_COOKIE}=;`))).toBe(true)
    const session = cookies(res).find((c) => c.startsWith(`${COOKIE}=`))!
    const { profileFromNodeRequest } = await import('./session')
    const request = { headers: { cookie: session.split(';')[0] } } as never
    expect(await profileFromNodeRequest(request, env)).toEqual({
      name: 'Octo Owner',
      picture: 'https://avatars.githubusercontent.com/u/1?v=4',
    })
  })

  it('refuses an account that is not on the list', async () => {
    const res = await finishGithubLogin(
      callback('code=the-code&state=abc', `${STATE_COOKIE}=abc`),
      {
        env,
        fetch: github('stranger'),
        isMember: async () => false,
      },
    )
    expect(location(res)).toBe('/login?error=github_not_allowed')
    expect(cookies(res).some((c) => c.startsWith(`${COOKIE}=`))).toBe(false)
  })

  it('signs in an account the owner invited to a project, as that member', async () => {
    const asked: string[] = []
    const res = await finishGithubLogin(
      callback('code=the-code&state=abc', `${STATE_COOKIE}=abc`),
      {
        env,
        fetch: github('Invited-One'),
        isMember: async (login) => {
          asked.push(login)
          return login === 'invited-one'
        },
      },
    )
    expect(asked).toEqual(['invited-one'])
    expect(location(res)).toBe('/')
    const session = cookies(res).find((c) => c.startsWith(`${COOKIE}=`))!
    const { memberFromNodeRequest, ownerFromNodeRequest } = await import('./session')
    const request = { headers: { cookie: session.split(';')[0] } } as never
    expect(await memberFromNodeRequest(request, env)).toBe('invited-one')
    expect(await ownerFromNodeRequest(request, env)).toBe(false)
  })

  it('refuses a state that does not match the cookie, before calling GitHub', async () => {
    const fetch = github('owner')
    for (const req of [
      callback('code=the-code&state=abc', `${STATE_COOKIE}=other`),
      callback('code=the-code&state=abc'),
      callback('code=the-code', `${STATE_COOKIE}=abc`),
    ]) {
      const res = await finishGithubLogin(req, { env, fetch })
      expect(location(res)).toBe('/login?error=github_state')
      expect(cookies(res).some((c) => c.startsWith(`${COOKIE}=`))).toBe(false)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports a code GitHub refused without signing anyone in', async () => {
    const res = await finishGithubLogin(
      callback('code=the-code&state=abc', `${STATE_COOKIE}=abc`),
      {
        env,
        fetch: github('owner', { tokenError: 'bad_verification_code' }),
      },
    )
    expect(location(res)).toBe('/login?error=github_failed')
    expect(cookies(res).some((c) => c.startsWith(`${COOKIE}=`))).toBe(false)
  })

  it('reports the person declining on GitHub', async () => {
    const res = await finishGithubLogin(
      callback('error=access_denied&state=abc', `${STATE_COOKIE}=abc`),
      { env, fetch: github('owner') },
    )
    expect(location(res)).toBe('/login?error=github_denied')
  })
})
