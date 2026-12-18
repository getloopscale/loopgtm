/**
 * The TikTok accounts LoopGTM posts to, connected through TikTok Login Kit for web (OAuth 2.0 with
 * a state, no PKCE for web apps). Each account keeps its tokens in its own LoopZero credential file,
 * `tiktok-<user name>.json` (0600), never in the database, so the English and the Portuguese
 * accounts sit side by side.
 *
 * An access token lasts about a day and a refresh token about 180 days. Every refresh hands back a
 * new refresh token and kills the one sent, so the new pair is written back at once and two
 * refreshes of one account never run side by side.
 *
 * Scopes: `video.upload` sends a video to the account's TikTok inbox as a draft, which the owner
 * posts from the app. `video.publish` posts directly; it is asked for only once TikTok has audited
 * the app (`TIKTOK_DIRECT_POST`), since an unaudited app may post only to private accounts.
 */
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import { generateOAuthState, verifyOAuthState } from 'loopzero/server/auth'
import {
  authFilePath,
  persistOAuthTokens,
  readStoredOAuth,
  type CredentialStoreConfig,
} from 'loopzero-agents/auth'
import { z } from 'zod'

import { cookieValue, publicOrigin, redirect, stateCookie } from '../oauth-state'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>
type Deps = { env?: NodeJS.ProcessEnv; fetch?: Fetch; now?: () => number }

export const TIKTOK_STATE_COOKIE = 'loopgtm_tiktok_state'
const CALLBACK = '/api/connect/tiktok/callback'
const AUTHORIZE_URL = 'https://www.tiktok.com/v2/auth/authorize/'
const API = 'https://open.tiktokapis.com/v2'
const TOKEN_URL = `${API}/oauth/token/`
/** Read who the account is, and send videos to its inbox. */
const SCOPES = ['user.info.basic', 'user.info.profile', 'video.upload']
const DIRECT_POST_SCOPE = 'video.publish'
/** Refresh a minute before expiry, so a call never leaves with a dead token. */
const SKEW_MS = 60_000

/** A TikTok user name: letters, digits, `_` and `.`, at most 24 characters. */
const USERNAME = /^[a-z0-9_.]{1,24}$/
const ACCOUNT_FILE = /^tiktok-([a-z0-9_.]{1,24})\.json$/

const TIKTOK_STORE: CredentialStoreConfig = {
  home: homedir(),
  dirName: '.loopzero',
  fileName: 'tiktok.json',
  homeEnvVar: 'LOOPZERO_AUTH_HOME',
}

/** The credential file of the TikTok account `username`. */
export function tiktokStoreOf(username: string): CredentialStoreConfig {
  if (!USERNAME.test(username)) throw new Error(`Not a TikTok user name: ${username}`)
  return { ...TIKTOK_STORE, fileName: `tiktok-${username}.json` }
}

/** The user names of the connected TikTok accounts, read from their files. */
export function tiktokAccounts(env: NodeJS.ProcessEnv = process.env): string[] {
  const dir = dirname(authFilePath(TIKTOK_STORE, env))
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .flatMap((file) => ACCOUNT_FILE.exec(file)?.[1] ?? [])
    .sort()
}

type Config = { clientKey: string; clientSecret: string; redirectUri: string; scopes: string[] }

/**
 * Until TikTok reviews the app, only its sandbox can sign in, and only the accounts listed as its
 * target users. `TIKTOK_SANDBOX=1` points LoopGTM at the sandbox keys; turning it off after the
 * review moves every new connection to the production app.
 */
function keyNames(env: NodeJS.ProcessEnv): [key: string, secret: string] {
  return env.TIKTOK_SANDBOX === '1'
    ? ['TIKTOK_SANDBOX_CLIENT_KEY', 'TIKTOK_SANDBOX_CLIENT_SECRET']
    : ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET']
}

function tiktokConfig(env: NodeJS.ProcessEnv): { config: Config } | { missing: string[] } {
  const [keyName, secretName] = keyNames(env)
  const clientKey = env[keyName]
  const clientSecret = env[secretName]
  if (!clientKey || !clientSecret) {
    return { missing: [keyName, secretName].filter((name) => !env[name]) }
  }
  return {
    config: {
      clientKey,
      clientSecret,
      redirectUri: `${publicOrigin(env)}${CALLBACK}`,
      scopes: env.TIKTOK_DIRECT_POST === '1' ? [...SCOPES, DIRECT_POST_SCOPE] : SCOPES,
    },
  }
}

/** Whether the app keys are in the environment, so the owner can connect. */
export function tiktokConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !('missing' in tiktokConfig(env))
}

const cookieFor = (value: string, maxAge: number, config: Config) =>
  stateCookie(TIKTOK_STATE_COOKIE, value, {
    path: CALLBACK,
    maxAge,
    secure: config.redirectUri.startsWith('https://'),
  })

/** `GET /api/connect/tiktok`: off to TikTok's consent screen, with the state in a cookie. */
export function startTiktokConnect(env: NodeJS.ProcessEnv = process.env): Response {
  const found = tiktokConfig(env)
  if ('missing' in found) {
    return Response.json(
      { error: 'tiktok_not_configured', missing: found.missing },
      { status: 503 },
    )
  }
  const { config } = found
  const state = generateOAuthState()
  const url = new URL(AUTHORIZE_URL)
  url.searchParams.set('client_key', config.clientKey)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', config.scopes.join(','))
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('state', state)
  return redirect(url.toString(), new Headers({ 'set-cookie': cookieFor(state, 600, config) }))
}

const tokenAnswer = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number(),
  open_id: z.string().min(1),
  scope: z.string(),
})
type TokenAnswer = z.infer<typeof tokenAnswer>

/** A refused or failed token request; `status` 400 or 401 means the grant itself is no good. */
export class TiktokTokenError extends Error {
  override readonly name = 'TiktokTokenError'
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** TikTok's token endpoint: the app key and secret go in the form body. */
async function postToken(
  body: Record<string, string>,
  config: Config,
  fetch: Fetch,
): Promise<TokenAnswer> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      client_key: config.clientKey,
      client_secret: config.clientSecret,
      ...body,
    }).toString(),
  })
  const json: unknown = await res.json().catch(() => ({}))
  const parsed = tokenAnswer.safeParse(json)
  if (!res.ok || !parsed.success) {
    const refusal = z
      .object({ error: z.string().optional(), error_description: z.string().optional() })
      .safeParse(json)
    const reason = refusal.success
      ? [refusal.data.error, refusal.data.error_description].filter(Boolean).join(': ')
      : ''
    throw new TiktokTokenError(
      `TikTok token request failed: ${reason || `HTTP ${res.status}`}`,
      res.status,
    )
  }
  return parsed.data
}

const userAnswer = z.object({
  data: z.object({
    user: z.object({ open_id: z.string(), username: z.string().min(1) }),
  }),
})

/** The user name of the account a token belongs to, lowercase. */
async function usernameOf(
  access: string,
  fetch: Fetch,
): Promise<{ openId: string; username: string }> {
  const res = await fetch(`${API}/user/info/?fields=open_id,username,display_name`, {
    headers: { authorization: `Bearer ${access}` },
  })
  const parsed = userAnswer.safeParse(await res.json().catch(() => ({})))
  if (!res.ok || !parsed.success) throw new Error(`TikTok user info failed: HTTP ${res.status}`)
  const { open_id, username } = parsed.data.data.user
  return { openId: open_id, username: username.toLowerCase() }
}

/** `GET /api/connect/tiktok/callback`: checks the state, trades the code, keeps the tokens. */
export async function finishTiktokConnect(request: Request, deps: Deps = {}): Promise<Response> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  const found = tiktokConfig(env)
  if ('missing' in found) return redirect('/setup?tiktok=not_configured')
  const { config } = found
  const headers = new Headers({ 'set-cookie': cookieFor('', 0, config) })
  const query = new URL(request.url).searchParams
  const state = cookieValue(request, TIKTOK_STATE_COOKIE)
  if (!state || !verifyOAuthState(query.get('state') ?? '', state)) {
    return redirect('/setup?tiktok=state', headers)
  }
  if (query.get('error')) return redirect('/setup?tiktok=denied', headers)
  const code = query.get('code')
  if (!code) return redirect('/setup?tiktok=failed', headers)
  try {
    const answer = await postToken(
      { code, grant_type: 'authorization_code', redirect_uri: config.redirectUri },
      config,
      fetch,
    )
    // The owner may untick a scope on TikTok's screen; without the upload nothing could be sent.
    const granted = answer.scope.split(',')
    if (!granted.includes('video.upload')) {
      throw new Error(`TikTok did not grant video.upload: granted ${answer.scope}`)
    }
    const { username } = await usernameOf(answer.access_token, fetch)
    persistOAuthTokens(
      'tiktok',
      {
        access: answer.access_token,
        refresh: answer.refresh_token,
        expires: now() + answer.expires_in * 1000,
        accountId: answer.open_id,
      },
      tiktokStoreOf(username),
      env,
    )
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'tiktok_connect_failed',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    return redirect('/setup?tiktok=failed', headers)
  }
  return redirect('/setup?tiktok=connected', headers)
}

export class TiktokNotConnectedError extends Error {
  override readonly name = 'TiktokNotConnectedError'
  constructor(username: string) {
    super(
      `The TikTok account @${username} is not connected: connect it on the Setup page while signed in to it on tiktok.com`,
    )
  }
}

/** Refreshes in flight, by credential file: a refresh token works once. */
const refreshing = new Map<string, Promise<string>>()

/** A fresh access token for the TikTok account `username`, refreshed and written back near expiry. */
export async function tiktokAccessToken(username: string, deps: Deps = {}): Promise<string> {
  const env = deps.env ?? process.env
  const now = deps.now ?? Date.now
  const store = tiktokStoreOf(username)
  const stored = readStoredOAuth(store, env)
  if (!stored) throw new TiktokNotConnectedError(username)
  if (stored.expires - SKEW_MS > now()) return stored.access
  const { refresh } = stored
  if (refresh === undefined) throw new TiktokNotConnectedError(username)
  const key = authFilePath(store, env)
  const pending = refreshing.get(key)
  if (pending) return pending
  const next = refreshToken(store, { refresh, accountId: stored.account_id }, deps).finally(() =>
    refreshing.delete(key),
  )
  refreshing.set(key, next)
  return next
}

async function refreshToken(
  store: CredentialStoreConfig,
  stored: { refresh: string; accountId?: string },
  deps: Deps,
): Promise<string> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  const found = tiktokConfig(env)
  if ('missing' in found) {
    throw new Error(`TikTok is not configured: ${found.missing.join(', ')} missing`)
  }
  const answer = await postToken(
    { grant_type: 'refresh_token', refresh_token: stored.refresh },
    found.config,
    fetch,
  )
  persistOAuthTokens(
    'tiktok',
    {
      access: answer.access_token,
      refresh: answer.refresh_token,
      expires: now() + answer.expires_in * 1000,
      accountId: answer.open_id || stored.accountId,
    },
    store,
    env,
  )
  return answer.access_token
}
