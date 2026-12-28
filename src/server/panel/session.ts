// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/panel/session.ts. See NOTICE.
import { createHash, timingSafeEqual } from 'node:crypto'

import { createSessionManager, createSessionManagerWeb } from 'loopzero/server/auth'

/**
 * Who the panel lets in, always through GitHub or Google: its one owner, an account on an allow list,
 * and the team members the owner invited to a project (module 22), each by GitHub login. There is no
 * password or shared token: a secret typed into a form can leak, and each provider adds its own
 * two-factor check.
 */
export type PanelSession = ({ owner: true } | { member: string }) & { profile?: Profile }

/** The name and photo the provider gave at sign in, shown in the menu. The photo is an https URL. */
export type Profile = { name: string; picture: string | null }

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

/** The name and photo of whoever a Node request is signed in as, or null without them. */
export async function profileFromNodeRequest(
  request: Parameters<ReturnType<typeof createSessionManager<PanelSession>>['getSession']>[0],
  env: NodeJS.ProcessEnv = process.env,
): Promise<Profile | null> {
  const c = config(env)
  if (!c) return null
  const session = await createSessionManager<PanelSession>(c).getSession(request)
  const profile = session?.profile
  return profile && typeof profile.name === 'string'
    ? { name: profile.name, picture: typeof profile.picture === 'string' ? profile.picture : null }
    : null
}

/**
 * Compares a bearer token in constant time, over hashes, so neither the length nor the content leaks.
 * The MCP endpoint uses it for `LOOPGTM_MCP_TOKEN`.
 */
export function tokenMatches(given: string, expected: string | undefined): boolean {
  if (!expected || expected.length < MIN_SECRET) return false
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

/** The `Set-Cookie` that signs the owner in, or undefined while the panel has no secret. */
export async function ownerSessionHeaders(
  env: NodeJS.ProcessEnv = process.env,
  profile?: Profile,
): Promise<Headers | undefined> {
  const c = config(env)
  if (!c) return undefined
  const headers = new Headers()
  await createSessionManagerWeb<PanelSession>(c).createSession(headers, {
    owner: true,
    ...(profile ? { profile } : {}),
  })
  return headers
}

/** The `Set-Cookie` that signs a team member in by GitHub login, or undefined without a secret. */
export async function memberSessionHeaders(
  login: string,
  env: NodeJS.ProcessEnv = process.env,
  profile?: Profile,
): Promise<Headers | undefined> {
  const c = config(env)
  if (!c) return undefined
  const headers = new Headers()
  await createSessionManagerWeb<PanelSession>(c).createSession(headers, {
    member: login.toLowerCase(),
    ...(profile ? { profile } : {}),
  })
  return headers
}

export function logoutHeaders(env: NodeJS.ProcessEnv = process.env): Headers {
  const headers = new Headers()
  const c = config(env)
  if (c) createSessionManagerWeb<PanelSession>(c).destroySession(headers)
  return headers
}
