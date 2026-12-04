/**
 * Sign in to the panel with Google, over OpenID Connect: authorization code with PKCE, a state
 * against cross-site requests and a nonce against a replayed ID token, all three kept in one short,
 * HttpOnly cookie scoped to the callback. The verified emails in `GOOGLE_ALLOWED_EMAILS` get in as
 * the owner. It reuses the Google OAuth client of the Search Console connection, which needs
 * `/api/auth/google/callback` as one more redirect URI.
 */
import {
  discoverOidcProvider,
  generateNonce,
  generateOAuthState,
  generatePkceChallenge,
  type OidcMetadata,
  verifyOAuthState,
} from 'loopzero/server/auth'
import { z } from 'zod'

import { cookieValue, publicOrigin, redirect, stateCookie as cookie } from '../oauth-state'

import { ownerSessionHeaders } from './session'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>
type Discover = (
  issuer: string,
) => Promise<Pick<OidcMetadata, 'issuer' | 'authorization_endpoint' | 'token_endpoint'>>

/** Kept apart from the Search Console connection's state cookie, so the two flows never mix. */
export const STATE_COOKIE = 'loopgtm_google_signin'
const CALLBACK = '/api/auth/google/callback'
const FLOW_SECONDS = 600
const ISSUER = 'https://accounts.google.com'
/** Google signs ID tokens with either form of its issuer. */
const ISSUERS = [ISSUER, 'accounts.google.com']

export type GoogleSignInConfig = {
  clientId: string
  clientSecret: string
  /** Lower case emails. */
  allowed: string[]
  redirectUri: string
}

export function googleSignInConfig(
  env: NodeJS.ProcessEnv = process.env,
): { config: GoogleSignInConfig } | { missing: string[] } {
  const allowed = (env.GOOGLE_ALLOWED_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
  const missing = [
    env.GOOGLE_OAUTH_CLIENT_ID ? null : 'GOOGLE_OAUTH_CLIENT_ID',
    env.GOOGLE_OAUTH_CLIENT_SECRET ? null : 'GOOGLE_OAUTH_CLIENT_SECRET',
    allowed.length ? null : 'GOOGLE_ALLOWED_EMAILS',
  ].filter((name): name is string => name !== null)
  if (missing.length) return { missing }
  return {
    config: {
      clientId: env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
      allowed,
      redirectUri: `${publicOrigin(env)}${CALLBACK}`,
    },
  }
}

const flowCookie = (value: string, maxAge: number, config: GoogleSignInConfig) =>
  cookie(STATE_COOKIE, value, {
    path: CALLBACK,
    maxAge,
    secure: config.redirectUri.startsWith('https://'),
  })

/** Google's endpoints, read from its discovery document and checked to be Google's. */
async function googleEndpoints(discover: Discover) {
  const metadata = await discover(ISSUER)
  if (metadata.issuer !== ISSUER) {
    throw new Error(`Google's discovery document names another issuer: ${metadata.issuer}`)
  }
  return metadata
}

type Deps = { env?: NodeJS.ProcessEnv; discover?: Discover }

/** `GET /api/auth/google`: off to Google, asking only who the person is: email, name and photo. */
export async function startGoogleLogin(deps: Deps = {}): Promise<Response> {
  const env = deps.env ?? process.env
  const found = googleSignInConfig(env)
  if ('missing' in found) {
    return Response.json(
      { error: 'google_not_configured', missing: found.missing },
      { status: 503 },
    )
  }
  const { config } = found
  const metadata = await googleEndpoints(deps.discover ?? discoverOidcProvider)
  const state = generateOAuthState()
  const nonce = generateNonce()
  const pkce = await generatePkceChallenge()
  const url = new URL(metadata.authorization_endpoint)
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid email profile')
  url.searchParams.set('state', state)
  url.searchParams.set('nonce', nonce)
  url.searchParams.set('code_challenge', pkce.codeChallenge)
  url.searchParams.set('code_challenge_method', pkce.codeChallengeMethod)
  url.searchParams.set('prompt', 'select_account')
  // Base64url values never hold a dot, so one cookie carries the three.
  const value = [state, pkce.codeVerifier, nonce].join('.')
  return redirect(
    url.toString(),
    new Headers({ 'set-cookie': flowCookie(value, FLOW_SECONDS, config) }),
  )
}

const Claims = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  nonce: z.string().optional(),
  email: z.string().optional(),
  email_verified: z.boolean().optional(),
  name: z.string().optional(),
  picture: z.string().optional(),
})

/**
 * The claims of the ID token Google returned for `code`. The token comes straight from Google's
 * token endpoint over TLS, which OpenID Connect Core 3.1.3.7 (6) accepts in place of checking its
 * signature; issuer, audience, expiry and nonce are still checked here. Throws with the reason.
 */
async function claimsFor(
  code: string,
  flow: { verifier: string; nonce: string },
  config: GoogleSignInConfig,
  tokenEndpoint: string,
  fetch: Fetch,
  now: number,
) {
  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: flow.verifier,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
    }).toString(),
  })
  const body = (await res.json().catch(() => ({}))) as { id_token?: unknown; error?: unknown }
  if (!res.ok || typeof body.id_token !== 'string') {
    throw new Error(`Google refused the code: ${String(body.error ?? `HTTP ${res.status}`)}`)
  }
  const payload = body.id_token.split('.')[1] ?? ''
  const parsed = Claims.safeParse(
    JSON.parse(Buffer.from(payload, 'base64url').toString('utf8') || 'null'),
  )
  if (!parsed.success) throw new Error('Google returned an ID token without the expected claims')
  const claims = parsed.data
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!ISSUERS.includes(claims.iss)) throw new Error(`ID token from another issuer: ${claims.iss}`)
  if (!audiences.includes(config.clientId)) throw new Error('ID token for another client')
  if (claims.exp <= now) throw new Error('ID token expired')
  if (claims.nonce !== flow.nonce) throw new Error('ID token nonce does not match this sign in')
  return claims
}

/**
 * `GET /api/auth/google/callback`: checks the state against the cookie before anything else,
 * exchanges the code with its PKCE verifier, checks the ID token, and signs the owner in only for a
 * verified email on the list. Every outcome ends on a page and clears the flow cookie.
 */
export async function finishGoogleLogin(
  request: Request,
  deps: Deps & { fetch?: Fetch; now?: () => number } = {},
): Promise<Response> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))()
  const found = googleSignInConfig(env)
  if ('missing' in found) return redirect('/login?error=google_not_configured')
  const { config } = found
  const headers = new Headers({ 'set-cookie': flowCookie('', 0, config) })
  const query = new URL(request.url).searchParams
  const [kept = '', verifier = '', nonce = ''] = cookieValue(request, STATE_COOKIE).split('.')
  if (!verifier || !nonce || !verifyOAuthState(query.get('state') ?? '', kept)) {
    return redirect('/login?error=google_state', headers)
  }
  if (query.get('error')) return redirect('/login?error=google_denied', headers)
  const code = query.get('code')
  if (!code) return redirect('/login?error=google_failed', headers)
  let claims: z.infer<typeof Claims>
  try {
    const metadata = await googleEndpoints(deps.discover ?? discoverOidcProvider)
    claims = await claimsFor(code, { verifier, nonce }, config, metadata.token_endpoint, fetch, now)
  } catch (error) {
    console.error(
      JSON.stringify({ event: 'google_login_failed', message: (error as Error).message }),
    )
    return redirect('/login?error=google_failed', headers)
  }
  const email = (claims.email ?? '').toLowerCase()
  if (claims.email_verified !== true || !config.allowed.includes(email)) {
    console.error(
      JSON.stringify({ event: 'google_login_refused', email, verified: claims.email_verified }),
    )
    return redirect('/login?error=google_not_allowed', headers)
  }
  const session = await ownerSessionHeaders(env, {
    name: claims.name || email,
    picture: claims.picture || null,
  })
  if (!session) return redirect('/login?error=google_not_configured', headers)
  for (const c of session.getSetCookie()) headers.append('set-cookie', c)
  return redirect('/', headers)
}
