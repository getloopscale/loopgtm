import { readStoredOAuth, resolveCredential } from 'loopzero-sdk/auth'

import { CHATGPT_STORE } from './chatgpt-login'

/**
 * The OpenAI device login's OAuth settings, needed to refresh the stored credential. They mirror the
 * SDK's own `OPENAI_OAUTH_CONFIG`, which is not exported; `codexFetch`, which would make this file
 * unnecessary, is not exported either (getloopscale/loopzero-sdk#5).
 */
const OPENAI_OAUTH = {
  provider: 'openai',
  authorizeEndpoint: 'https://auth.openai.com/oauth/authorize',
  tokenEndpoint: 'https://auth.openai.com/oauth/token',
  clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
  scopes: ['openid', 'profile', 'email', 'offline_access'],
  redirectUri: 'https://auth.openai.com/deviceauth/callback',
}

export const CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex'

/** A fetch that signs each request with the owner's ChatGPT credential, refreshed when it is about to expire. */
export async function codexFetch(input: string, init: RequestInit = {}, env = process.env) {
  const resolved = await resolveCredential({
    provider: 'openai',
    store: CHATGPT_STORE,
    oauth: OPENAI_OAUTH,
    env,
  })
  if (!resolved) {
    throw new Error('No ChatGPT credential: connect the subscription in the panel setup first')
  }
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${resolved.apiKey}`)
  headers.set('originator', 'loopzero')
  const accountId = readStoredOAuth(CHATGPT_STORE, env)?.account_id
  if (accountId) headers.set('ChatGPT-Account-Id', accountId)
  return fetch(input, { ...init, headers })
}
