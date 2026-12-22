/**
 * The owner's Google account, connected once for Search Console, Google Analytics and Google Ads
 * (modules 7, 8 and 20). The tokens live in the LoopZero credential file `google.json` (0600), next to the
 * ChatGPT login, and never in the database. LoopZero's own refresh sends no client secret, which a
 * Google web client requires, so the refresh is done here and written back through LoopZero.
 */
import { homedir } from 'node:os'

import { generateOAuthState, verifyOAuthState } from 'loopzero/server/auth'
import {
  persistOAuthTokens,
  readStoredOAuth,
  type CredentialStoreConfig,
} from 'loopzero-agents/auth'

import { cookieValue, publicOrigin, redirect, stateCookie } from '../oauth-state'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export const GOOGLE_STORE: CredentialStoreConfig = {
  home: homedir(),
  dirName: '.loopzero',
  fileName: 'google.json',
  homeEnvVar: 'LOOPZERO_AUTH_HOME',
}

export const GOOGLE_STATE_COOKIE = 'loopgtm_google_state'
const CALLBACK = '/api/connect/google/callback'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPES = [
  // Full access only to submit the sitemap when an article goes online; nothing else is written.
  'https://www.googleapis.com/auth/webmasters',
  'https://www.googleapis.com/auth/analytics.readonly',
  // Google Ads has no read only scope; LoopGTM only reads keyword ideas with it (module 7).
  'https://www.googleapis.com/auth/adwords',
]
/** Refresh a minute before Google's expiry, so a call never leaves with a dead token. */
const SKEW_MS = 60_000

export class GoogleNotConnectedError extends Error {
  override readonly name = 'GoogleNotConnectedError'
  constructor() {
    super('Google is not connected: sign in once at /api/connect/google')
  }
}

export type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string }

export function googleConfig(
  env: NodeJS.ProcessEnv = process.env,
): { config: GoogleConfig } | { missing: string[] } {
  const missing = ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'].filter((k) => !env[k])
  if (missing.length) return { missing }
  return {
    config: {
      clientId: env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
      redirectUri: `${publicOrigin(env)}${CALLBACK}`,
    },
  }
}

const cookieFor = (value: string, maxAge: number, config: GoogleConfig) =>
  stateCookie(GOOGLE_STATE_COOKIE, value, {
    path: CALLBACK,
    maxAge,
    secure: config.redirectUri.startsWith('https://'),
  })

/** `GET /api/connect/google`: off to Google's consent screen. */
export function startGoogleConnect(env: NodeJS.ProcessEnv = process.env): Response {
  const found = googleConfig(env)
  if ('missing' in found) {
    return Response.json(
      { error: 'google_not_configured', missing: found.missing },
      { status: 503 },
    )
  }
  const { config } = found
  const state = generateOAuthState()
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', SCOPES.join(' '))
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent')
  url.searchParams.set('state', state)
  return redirect(url.toString(), new Headers({ 'set-cookie': cookieFor(state, 600, config) }))
}

type TokenAnswer = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

async function postToken(body: Record<string, string>, fetch: Fetch): Promise<TokenAnswer> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(body).toString(),
  })
  const answer = (await res.json().catch(() => ({}))) as TokenAnswer
  if (!res.ok || !answer.access_token) {
    const reason = [answer.error, answer.error_description].filter(Boolean).join(': ')
    throw new Error(`Google token request failed: ${reason || `HTTP ${res.status}`}`)
  }
  return answer
}

type Deps = { env?: NodeJS.ProcessEnv; fetch?: Fetch; now?: () => number }

/** `GET /api/connect/google/callback`: checks the state, trades the code, keeps the tokens. */
export async function finishGoogleConnect(request: Request, deps: Deps = {}): Promise<Response> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  const found = googleConfig(env)
  if ('missing' in found) return redirect('/analytics?google=not_configured')
  const { config } = found
  const headers = new Headers({ 'set-cookie': cookieFor('', 0, config) })
  const query = new URL(request.url).searchParams
  if (!verifyOAuthState(query.get('state') ?? '', cookieValue(request, GOOGLE_STATE_COOKIE))) {
    return redirect('/analytics?google=state', headers)
  }
  if (query.get('error')) return redirect('/analytics?google=denied', headers)
  const code = query.get('code')
  if (!code) return redirect('/analytics?google=failed', headers)
  try {
    const answer = await postToken(
      {
        grant_type: 'authorization_code',
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
      },
      fetch,
    )
    if (!answer.refresh_token) throw new Error('Google returned no refresh token')
    persistOAuthTokens(
      'google',
      {
        access: answer.access_token!,
        refresh: answer.refresh_token,
        expires: now() + (answer.expires_in ?? 0) * 1000,
      },
      GOOGLE_STORE,
      env,
    )
  } catch (error) {
    console.error(
      JSON.stringify({ event: 'google_connect_failed', message: (error as Error).message }),
    )
    return redirect('/analytics?google=failed', headers)
  }
  return redirect('/analytics?google=connected', headers)
}

export function googleConnected(env: NodeJS.ProcessEnv = process.env): boolean {
  return readStoredOAuth(GOOGLE_STORE, env) !== undefined
}

/** A fresh access token for Google's APIs, refreshed and written back when it is about to expire. */
export async function googleAccessToken(deps: Deps = {}): Promise<string> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  const stored = readStoredOAuth(GOOGLE_STORE, env)
  if (!stored) throw new GoogleNotConnectedError()
  if (stored.expires - SKEW_MS > now()) return stored.access
  // An expired token with nothing to refresh it is a connection that has to be made again.
  const refresh = stored.refresh
  if (refresh === undefined) throw new GoogleNotConnectedError()
  const found = googleConfig(env)
  if ('missing' in found) {
    throw new Error(`Google is not configured: ${found.missing.join(', ')} missing`)
  }
  const answer = await postToken(
    {
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: found.config.clientId,
      client_secret: found.config.clientSecret,
    },
    fetch,
  )
  persistOAuthTokens(
    'google',
    {
      access: answer.access_token!,
      // Google keeps the refresh token unless it sends a new one.
      refresh: answer.refresh_token ?? refresh,
      expires: now() + (answer.expires_in ?? 0) * 1000,
    },
    GOOGLE_STORE,
    env,
  )
  return answer.access_token!
}
