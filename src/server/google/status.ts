/**
 * The owner's Google connection as the Setup page shows it: whether it exists and which of the
 * permissions LoopGTM asks for it grants. The granted scopes come from Google's token info, so a
 * connection made before a scope was added shows that scope as missing.
 */
import type { GooglePermissions, GoogleStatus } from '../../shared/panel'

import { googleAccessToken, googleConfig, googleConnected } from './oauth'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const CONNECT_PATH = '/api/connect/google'
const TOKEN_INFO = 'https://oauth2.googleapis.com/tokeninfo'
const SCOPE: Record<keyof GooglePermissions, string> = {
  searchConsole: 'https://www.googleapis.com/auth/webmasters.readonly',
  analytics: 'https://www.googleapis.com/auth/analytics.readonly',
  ads: 'https://www.googleapis.com/auth/adwords',
}

type Deps = { env?: NodeJS.ProcessEnv; fetch?: Fetch; now?: () => number }

async function grantedScopes(token: string, fetch: Fetch): Promise<Set<string>> {
  const res = await fetch(`${TOKEN_INFO}?access_token=${encodeURIComponent(token)}`)
  const answer = (await res.json().catch(() => ({}))) as { scope?: string; error?: string }
  if (!res.ok) {
    throw new Error(`Google token info failed (${res.status}): ${answer.error ?? 'no message'}`)
  }
  return new Set((answer.scope ?? '').split(' ').filter(Boolean))
}

export async function googleStatus(deps: Deps = {}): Promise<GoogleStatus> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const found = googleConfig(env)
  if ('missing' in found) return { state: 'not_configured', missing: found.missing }
  if (!googleConnected(env)) return { state: 'not_connected', connectPath: CONNECT_PATH }
  try {
    const scopes = await grantedScopes(await googleAccessToken({ ...deps, env, fetch }), fetch)
    return {
      state: 'connected',
      connectPath: CONNECT_PATH,
      permissions: {
        searchConsole: scopes.has(SCOPE.searchConsole),
        analytics: scopes.has(SCOPE.analytics),
        ads: scopes.has(SCOPE.ads),
      },
    }
  } catch (error) {
    const message = (error as Error).message
    console.error(JSON.stringify({ event: 'google_status_failed', message }))
    return { state: 'failed', connectPath: CONNECT_PATH, error: message }
  }
}
