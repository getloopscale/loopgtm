// Adapted from getloopscale/aifactory (Apache-2.0), src/server/panel/session.ts. See NOTICE.
import { createHash, timingSafeEqual } from 'node:crypto'

import {
  checkThrottle,
  createSessionManager,
  createSessionManagerWeb,
  recordAttempt,
} from 'loopzero/server/auth'
import { InMemoryStore } from 'loopzero/server/rate-limit'

/**
 * Who the panel lets in: its one owner, who proves it with the token in `LOOPGTM_PANEL_TOKEN` or a
 * GitHub login on the allow list, and the team members the owner invited to a project (module 22),
 * each by GitHub login.
 */
export type PanelSession = { owner: true } | { member: string }

export const COOKIE = 'loopgtm_panel'
/** LoopZero reads `maxAge` in seconds, for the expiry it seals and for the cookie's `Max-Age`. */
const WEEK_SECONDS = 7 * 24 * 3600
export const MIN_SECRET = 32

function config(env: NodeJS.ProcessEnv) {
  const secret = env.LOOPGTM_PANEL_SECRET
  if (!secret || secret.length < MIN_SECRET) return undefined
  return { secret, cookieName: COOKIE, maxAge: WEEK_SECONDS }
}

/** Reads the session cookie of a Node request. Without a secret nobody is signed in. */
export async function ownerFromNodeRequest(
  request: Parameters<ReturnType<typeof createSessionManager<PanelSession>>['getSession']>[0],
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const c = config(env)
  if (!c) return false
  const session = await createSessionManager<PanelSession>(c).getSession(request)
  return !!session && 'owner' in session && session.owner === true
}

/** The GitHub login of the team member a Node request is signed in as, or null. */
export async function memberFromNodeRequest(
  request: Parameters<ReturnType<typeof createSessionManager<PanelSession>>['getSession']>[0],
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const c = config(env)
  if (!c) return null
  const session = await createSessionManager<PanelSession>(c).getSession(request)
  return session && 'member' in session && typeof session.member === 'string'
    ? session.member
    : null
}

/** Compares in constant time, over hashes, so neither the length nor the content leaks. */
export function tokenMatches(given: string, expected: string | undefined): boolean {
  if (!expected || expected.length < MIN_SECRET) return false
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

const attempts = new InMemoryStore()

export type LoginOutcome =
  { ok: true; headers: Headers } | { ok: false; status: 401 | 429 | 503; reason: string }

/**
 * Checks the token and, when it is right, issues the session cookie. The right token always signs
 * in, even after wrong ones, so nobody can lock the owner out by guessing. Wrong guesses are
 * counted per client, and after five that client's wrong guesses are refused for an hour.
 */
export async function login(
  token: string,
  client: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoginOutcome> {
  const c = config(env)
  if (!c || !env.LOOPGTM_PANEL_TOKEN) {
    return { ok: false, status: 503, reason: 'the panel has no token or secret configured' }
  }
  const identifier = createHash('sha256').update(client).digest('hex')
  const options = { store: attempts, identifier, maxAttempts: 5 }
  if (!tokenMatches(token, env.LOOPGTM_PANEL_TOKEN)) {
    const state = await checkThrottle(options)
    if (!state.allowed) return { ok: false, status: 429, reason: 'too many attempts, try later' }
    await recordAttempt(options, false)
    return { ok: false, status: 401, reason: 'wrong token' }
  }
  await recordAttempt(options, true)
  return { ok: true, headers: (await ownerSessionHeaders(env))! }
}

/** The `Set-Cookie` that signs the owner in, or undefined while the panel has no secret. */
export async function ownerSessionHeaders(
  env: NodeJS.ProcessEnv = process.env,
): Promise<Headers | undefined> {
  const c = config(env)
  if (!c) return undefined
  const headers = new Headers()
  await createSessionManagerWeb<PanelSession>(c).createSession(headers, { owner: true })
  return headers
}

/** The `Set-Cookie` that signs a team member in by GitHub login, or undefined without a secret. */
export async function memberSessionHeaders(
  login: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Headers | undefined> {
  const c = config(env)
  if (!c) return undefined
  const headers = new Headers()
  await createSessionManagerWeb<PanelSession>(c).createSession(headers, {
    member: login.toLowerCase(),
  })
  return headers
}

export function logoutHeaders(env: NodeJS.ProcessEnv = process.env): Headers {
  const headers = new Headers()
  const c = config(env)
  if (c) createSessionManagerWeb<PanelSession>(c).destroySession(headers)
  return headers
}
