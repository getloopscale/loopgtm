import { describe, expect, it, vi } from 'vitest'

import { finishGoogleLogin, googleSignInConfig, startGoogleLogin, STATE_COOKIE } from './google'
import { COOKIE, ownerFromNodeRequest, profileFromNodeRequest } from './session'

const env = {
  GOOGLE_OAUTH_CLIENT_ID: 'client-id.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
  GOOGLE_ALLOWED_EMAILS: 'Owner@Example.com, other@example.com',
  LOOPGTM_DOMAIN: 'gtm.example.com',
  LOOPGTM_PANEL_SECRET: 's'.repeat(40),
}

const METADATA = {
  issuer: 'https://accounts.google.com',
  authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  token_endpoint: 'https://oauth2.googleapis.com/token',
}
const discover = vi.fn(async () => METADATA)

const NOW = 1_800_000_000
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const idToken = (claims: Record<string, unknown>) =>
  `${b64({ alg: 'RS256' })}.${b64({
    iss: 'https://accounts.google.com',
    aud: env.GOOGLE_OAUTH_CLIENT_ID,
    exp: NOW + 3600,
    nonce: 'the-nonce',
    email: 'owner@example.com',
    email_verified: true,
    ...claims,
  })}.signature`

/** Google's token endpoint, answering with an ID token that carries `claims`. */
function google(claims: Record<string, unknown> = {}, opts: { status?: number } = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== METADATA.token_endpoint) return new Response('no route', { status: 404 })
    const body = new URLSearchParams(String(init?.body))
    expect(Object.fromEntries(body)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'the-code',
      code_verifier: 'the-verifier',
      client_id: env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret: 'client-secret',
      redirect_uri: 'https://gtm.example.com/api/auth/google/callback',
    })
    if (opts.status) return Response.json({ error: 'invalid_grant' }, { status: opts.status })
    return Response.json({ id_token: idToken(claims) })
  })
}

const STATE = 'the-state'
const flowCookie = `${STATE_COOKIE}=${STATE}.the-verifier.the-nonce`
const callback = (query: string, cookie: string | undefined = flowCookie) =>
  new Request(`https://gtm.example.com/api/auth/google/callback?${query}`, {
    headers: cookie ? { cookie } : {},
  })
const deps = (fetch: ReturnType<typeof google>) => ({ env, fetch, discover, now: () => NOW })
const location = (res: Response) => res.headers.get('location')
const sessionOf = (res: Response) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE}=`))

describe('the Google sign in', () => {
  it('names what is missing and builds the callback on the deployed domain', () => {
    expect(googleSignInConfig({})).toEqual({
      missing: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_ALLOWED_EMAILS'],
    })
    expect(googleSignInConfig(env)).toEqual({
      config: {
        clientId: env.GOOGLE_OAUTH_CLIENT_ID,
        clientSecret: 'client-secret',
        allowed: ['owner@example.com', 'other@example.com'],
        redirectUri: 'https://gtm.example.com/api/auth/google/callback',
      },
    })
  })

  it('sends the browser to Google with PKCE, a state and a nonce kept in a short cookie', async () => {
    const res = await startGoogleLogin({ env, discover })
    const url = new URL(location(res)!)
    expect(`${url.origin}${url.pathname}`).toBe(METADATA.authorization_endpoint)
    const q = url.searchParams
    expect(q.get('client_id')).toBe(env.GOOGLE_OAUTH_CLIENT_ID)
    expect(q.get('response_type')).toBe('code')
    expect(q.get('scope')).toBe('openid email profile')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const cookie = res.headers.getSetCookie()[0]!
    const [state, verifier, nonce] = cookie
      .split(';')[0]!
      .slice(STATE_COOKIE.length + 1)
      .split('.')
    expect(q.get('state')).toBe(state)
    expect(q.get('nonce')).toBe(nonce)
    expect(verifier).toBeTruthy()
    expect(q.get('code_challenge')).not.toBe(verifier)
    expect(cookie).toMatch(/Path=\/api\/auth\/google\/callback/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).toMatch(/Max-Age=600/)
  })

  it('answers 503 while Google sign in is not configured', async () => {
    expect((await startGoogleLogin({ env: {}, discover })).status).toBe(503)
  })

  it('signs the owner in for a verified email on the list, whatever its case', async () => {
    const fetch = google({
      email: 'OWNER@example.com',
      name: 'Ada Lovelace',
      picture: 'https://lh3.googleusercontent.com/a/photo=s96-c',
    })
    const res = await finishGoogleLogin(callback(`code=the-code&state=${STATE}`), deps(fetch))
    expect(location(res)).toBe('/')
    const session = sessionOf(res)!
    const request = { headers: { cookie: session.split(';')[0] } } as never
    expect(await ownerFromNodeRequest(request, env)).toBe(true)
    expect(await profileFromNodeRequest(request, env)).toEqual({
      name: 'Ada Lovelace',
      picture: 'https://lh3.googleusercontent.com/a/photo=s96-c',
    })
  })

  it('refuses an email that is not on the list', async () => {
    const res = await finishGoogleLogin(
      callback(`code=the-code&state=${STATE}`),
      deps(google({ email: 'stranger@example.com' })),
    )
    expect(location(res)).toBe('/login?error=google_not_allowed')
    expect(sessionOf(res)).toBeUndefined()
  })

  it('refuses an email Google has not verified, even on the list', async () => {
    const res = await finishGoogleLogin(
      callback(`code=the-code&state=${STATE}`),
      deps(google({ email_verified: false })),
    )
    expect(location(res)).toBe('/login?error=google_not_allowed')
    expect(sessionOf(res)).toBeUndefined()
  })

  it.each([
    ['another audience', { aud: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example.com' }],
    ['an expired token', { exp: NOW - 1 }],
    ['another nonce', { nonce: 'replayed' }],
  ])('refuses an ID token with %s', async (_name, claims) => {
    const res = await finishGoogleLogin(
      callback(`code=the-code&state=${STATE}`),
      deps(google(claims)),
    )
    expect(location(res)).toBe('/login?error=google_failed')
    expect(sessionOf(res)).toBeUndefined()
  })

  it('refuses a state that does not match the cookie, before calling Google', async () => {
    const fetch = google()
    const res = await finishGoogleLogin(callback('code=the-code&state=forged'), deps(fetch))
    expect(location(res)).toBe('/login?error=google_state')
    expect(fetch).not.toHaveBeenCalled()
    const none = await finishGoogleLogin(callback(`code=the-code&state=${STATE}`, ''), deps(fetch))
    expect(location(none)).toBe('/login?error=google_state')
  })

  it('reports a code Google refused without signing anyone in', async () => {
    const res = await finishGoogleLogin(
      callback(`code=the-code&state=${STATE}`),
      deps(google({}, { status: 400 })),
    )
    expect(location(res)).toBe('/login?error=google_failed')
    expect(sessionOf(res)).toBeUndefined()
  })

  it('reports the person declining on Google, and always clears the flow cookie', async () => {
    const res = await finishGoogleLogin(
      callback(`error=access_denied&state=${STATE}`),
      deps(google()),
    )
    expect(location(res)).toBe('/login?error=google_denied')
    expect(res.headers.getSetCookie()[0]).toMatch(new RegExp(`^${STATE_COOKIE}=;.*Max-Age=0`))
  })
})
