/**
 * Sign in to the panel with GitHub (module 25). Plain OAuth: GitHub publishes no OIDC discovery for
 * user login. Only the accounts in `GITHUB_ALLOWED_LOGINS` get in, and they all get in as the one
 * owner the panel has. The token in `LOOPGTM_PANEL_TOKEN` keeps working as a way in when GitHub is
 * down or not configured.
 */
import { generateOAuthState, verifyOAuthState } from 'loopzero/server/auth'

import { ownerSessionHeaders } from './session'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export const STATE_COOKIE = 'loopgtm_github_state'
const CALLBACK = '/api/auth/github/callback'
const STATE_SECONDS = 600

export type GithubConfig = {
  clientId: string
  clientSecret: string
  /** Lower case logins. */
  allowed: string[]
  redirectUri: string
}

export function githubConfig(
  env: NodeJS.ProcessEnv = process.env,
): { config: GithubConfig } | { missing: string[] } {
  const allowed = (env.GITHUB_ALLOWED_LOGINS ?? '')
    .split(',')
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean)
  const missing = [
    env.GITHUB_OAUTH_CLIENT_ID ? null : 'GITHUB_OAUTH_CLIENT_ID',
    env.GITHUB_OAUTH_CLIENT_SECRET ? null : 'GITHUB_OAUTH_CLIENT_SECRET',
    allowed.length ? null : 'GITHUB_ALLOWED_LOGINS',
  ].filter((name): name is string => name !== null)
  if (missing.length) return { missing }
  const origin = env.LOOPGTM_DOMAIN
    ? `https://${env.LOOPGTM_DOMAIN}`
    : `http://localhost:${env.PORT ?? '3000'}`
  return {
    config: {
      clientId: env.GITHUB_OAUTH_CLIENT_ID!,
      clientSecret: env.GITHUB_OAUTH_CLIENT_SECRET!,
      allowed,
      redirectUri: `${origin}${CALLBACK}`,
    },
  }
}

function stateCookie(value: string, maxAge: number, secure: boolean): string {
  return [
    `${STATE_COOKIE}=${value}`,
    `Path=${CALLBACK}`,
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}

const redirect = (to: string, headers = new Headers()) => {
  headers.set('location', to)
  return new Response(null, { status: 302, headers })
}

/** `GET /api/auth/github`: off to GitHub, with a state kept in a cookie for ten minutes. */
export function startGithubLogin(env: NodeJS.ProcessEnv = process.env): Response {
  const found = githubConfig(env)
  if ('missing' in found) {
    return Response.json(
      { error: 'github_not_configured', missing: found.missing },
      { status: 503 },
    )
  }
  const { config } = found
  const state = generateOAuthState()
  const url = new URL('https://github.com/login/oauth/authorize')
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('scope', 'read:user')
  url.searchParams.set('state', state)
  url.searchParams.set('allow_signup', 'false')
  const secure = config.redirectUri.startsWith('https://')
  return redirect(
    url.toString(),
    new Headers({ 'set-cookie': stateCookie(state, STATE_SECONDS, secure) }),
  )
}

function cookieValue(request: Request, name: string): string {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return ''
}

/** The login of the GitHub account that approved `code`. Throws with GitHub's reason. */
async function githubLoginFor(code: string, config: GithubConfig, fetch: Fetch): Promise<string> {
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: config.redirectUri,
    }),
  })
  const token = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string
    error?: string
  }
  if (!tokenRes.ok || !token.access_token) {
    throw new Error(`GitHub refused the code: ${token.error ?? `HTTP ${tokenRes.status}`}`)
  }
  const userRes = await fetch('https://api.github.com/user', {
    headers: {
      authorization: `Bearer ${token.access_token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'LoopGTM',
    },
  })
  const user = (await userRes.json().catch(() => ({}))) as { login?: string }
  if (!userRes.ok || !user.login) {
    throw new Error(`GitHub did not return the account: HTTP ${userRes.status}`)
  }
  return user.login
}

/**
 * `GET /api/auth/github/callback`: checks the state against the cookie before anything else, asks
 * GitHub who approved, and signs that account in only when it is on the list. Every outcome ends on
 * a page, so the browser never shows raw JSON.
 */
export async function finishGithubLogin(
  request: Request,
  deps: { env?: NodeJS.ProcessEnv; fetch?: Fetch } = {},
): Promise<Response> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const found = githubConfig(env)
  if ('missing' in found) return redirect('/login?error=github_not_configured')
  const { config } = found
  const secure = config.redirectUri.startsWith('https://')
  const headers = new Headers({ 'set-cookie': stateCookie('', 0, secure) })
  const query = new URL(request.url).searchParams
  const state = query.get('state') ?? ''
  if (!verifyOAuthState(state, cookieValue(request, STATE_COOKIE))) {
    return redirect('/login?error=github_state', headers)
  }
  if (query.get('error')) return redirect('/login?error=github_denied', headers)
  const code = query.get('code')
  if (!code) return redirect('/login?error=github_failed', headers)
  let login: string
  try {
    login = await githubLoginFor(code, config, fetch)
  } catch (error) {
    console.error(
      JSON.stringify({ event: 'github_login_failed', message: (error as Error).message }),
    )
    return redirect('/login?error=github_failed', headers)
  }
  if (!config.allowed.includes(login.toLowerCase())) {
    console.error(JSON.stringify({ event: 'github_login_refused', login }))
    return redirect('/login?error=github_not_allowed', headers)
  }
  const session = await ownerSessionHeaders(env)
  if (!session) return redirect('/login?error=github_not_configured', headers)
  for (const cookie of session.getSetCookie()) headers.append('set-cookie', cookie)
  return redirect('/', headers)
}
