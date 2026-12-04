/**
 * The owner's LinkedIn member account, connected once so approved cards on the `linkedin` channel
 * publish as the owner (module 13 of docs/SPEC.md). The token lives in the LoopZero credential file
 * `linkedin.json` (0600), never in the database. LinkedIn gives apps outside its partner programme no
 * refresh token, and LoopZero stores an OAuth credential only with one, so the access token is kept
 * as a bearer credential. It lasts about 60 days; after that LinkedIn answers 401, which proves no
 * post was created, and the card fails asking the owner to connect again.
 */
import { homedir } from 'node:os'

import { generateOAuthState, verifyOAuthState } from 'loopzero/server/auth'
import { readAuthFile, writeCredential, type CredentialStoreConfig } from 'loopzero-agents/auth'

import { cookieValue, publicOrigin, redirect, stateCookie } from '../oauth-state'
import { PublishError, type Publisher } from '../queue/publish'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>
type Deps = { env?: NodeJS.ProcessEnv; fetch?: Fetch }

export const LINKEDIN_STORE: CredentialStoreConfig = {
  home: homedir(),
  dirName: '.loopzero',
  fileName: 'linkedin.json',
  homeEnvVar: 'LOOPZERO_AUTH_HOME',
}

export const LINKEDIN_STATE_COOKIE = 'loopgtm_linkedin_state'
const CALLBACK = '/api/connect/linkedin/callback'
/** Sign in with OpenID for the member id, and Share on LinkedIn to post as that member. */
const SCOPES = ['openid', 'profile', 'w_member_social']
/**
 * The monthly version of LinkedIn's REST API. LinkedIn retires each version about a year after it
 * ships, so `LINKEDIN_API_VERSION` overrides it without a release.
 */
const DEFAULT_API_VERSION = '202611'

type Config = { clientId: string; clientSecret: string; redirectUri: string }

function linkedinConfig(env: NodeJS.ProcessEnv): { config: Config } | { missing: string[] } {
  const missing = ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'].filter((k) => !env[k])
  if (missing.length) return { missing }
  return {
    config: {
      clientId: env.LINKEDIN_CLIENT_ID!,
      clientSecret: env.LINKEDIN_CLIENT_SECRET!,
      redirectUri: `${publicOrigin(env)}${CALLBACK}`,
    },
  }
}

const cookieFor = (value: string, maxAge: number, config: Config) =>
  stateCookie(LINKEDIN_STATE_COOKIE, value, {
    path: CALLBACK,
    maxAge,
    secure: config.redirectUri.startsWith('https://'),
  })

/** `GET /api/connect/linkedin`: off to LinkedIn's consent screen. */
export function startLinkedinConnect(env: NodeJS.ProcessEnv = process.env): Response {
  const found = linkedinConfig(env)
  if ('missing' in found) {
    return Response.json(
      { error: 'linkedin_not_configured', missing: found.missing },
      { status: 503 },
    )
  }
  const { config } = found
  const state = generateOAuthState()
  const url = new URL('https://www.linkedin.com/oauth/v2/authorization')
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('scope', SCOPES.join(' '))
  url.searchParams.set('state', state)
  return redirect(url.toString(), new Headers({ 'set-cookie': cookieFor(state, 600, config) }))
}

type TokenAnswer = { access_token?: string; error?: string; error_description?: string }

/** `GET /api/connect/linkedin/callback`: checks the state, trades the code, keeps the token. */
export async function finishLinkedinConnect(request: Request, deps: Deps = {}): Promise<Response> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const found = linkedinConfig(env)
  if ('missing' in found) return redirect('/setup?linkedin=not_configured')
  const { config } = found
  const headers = new Headers({ 'set-cookie': cookieFor('', 0, config) })
  const query = new URL(request.url).searchParams
  if (!verifyOAuthState(query.get('state') ?? '', cookieValue(request, LINKEDIN_STATE_COOKIE))) {
    return redirect('/setup?linkedin=state', headers)
  }
  if (query.get('error')) return redirect('/setup?linkedin=denied', headers)
  const code = query.get('code')
  if (!code) return redirect('/setup?linkedin=failed', headers)
  try {
    const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
      }).toString(),
    })
    const answer = (await res.json().catch(() => ({}))) as TokenAnswer
    if (!res.ok || !answer.access_token) {
      const reason = [answer.error, answer.error_description].filter(Boolean).join(': ')
      throw new Error(`LinkedIn token request failed: ${reason || `HTTP ${res.status}`}`)
    }
    // A token that cannot read the member would fail every post; refuse it now.
    const me = await fetch('https://api.linkedin.com/v2/userinfo', {
      headers: { authorization: `Bearer ${answer.access_token}` },
    })
    if (!me.ok) throw new Error(`LinkedIn userinfo failed: HTTP ${me.status}`)
    writeCredential({ provider: 'linkedin', apiKey: answer.access_token }, LINKEDIN_STORE, env)
  } catch (error) {
    console.error(
      JSON.stringify({ event: 'linkedin_connect_failed', message: (error as Error).message }),
    )
    return redirect('/setup?linkedin=failed', headers)
  }
  return redirect('/setup?linkedin=connected', headers)
}

function storedToken(env: NodeJS.ProcessEnv): string | undefined {
  const stored = readAuthFile(LINKEDIN_STORE, env)
  return stored && 'api_key' in stored ? stored.api_key : undefined
}

/** Whether a LinkedIn token is stored. */
export function linkedinConnected(env: NodeJS.ProcessEnv = process.env): boolean {
  return storedToken(env) !== undefined
}

const reconnect = (status: number) =>
  new PublishError(
    `LinkedIn refused the token (HTTP ${status}): connect LinkedIn again on the Setup page`,
    { created: false, retryable: false },
  )

/** The member the token belongs to. A read: any failure here proves no post was created. */
async function memberId(token: string, fetch: Fetch): Promise<string> {
  let res: Response
  try {
    res = await fetch('https://api.linkedin.com/v2/userinfo', {
      headers: { authorization: `Bearer ${token}` },
    })
  } catch (error) {
    throw new PublishError(`LinkedIn did not answer: ${(error as Error).message}`, {
      created: false,
    })
  }
  if (res.status === 401) throw reconnect(401)
  const { sub } = (await res.json().catch(() => ({}))) as { sub?: string }
  if (!res.ok || !sub) {
    throw new PublishError(`LinkedIn userinfo failed: HTTP ${res.status}`, { created: false })
  }
  return sub
}

/**
 * Posts a card's text on the owner's LinkedIn feed. Only an answer from LinkedIn that refuses the
 * post (4xx) proves nothing was created; a server error or a dropped connection may hide a post
 * that went out, so those go to "needs check".
 */
export function linkedinPublisher(deps: Deps = {}): Publisher {
  return async (card) => {
    const env = deps.env ?? process.env
    const fetch = deps.fetch ?? globalThis.fetch
    const token = storedToken(env)
    if (!token) {
      throw new PublishError('LinkedIn is not connected: connect it on the Setup page', {
        created: false,
        retryable: false,
      })
    }
    const member = await memberId(token, fetch)
    const text = card.title ? `${card.title}\n\n${card.body}` : card.body
    let res: Response
    try {
      res = await fetch('https://api.linkedin.com/rest/posts', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'linkedin-version': env.LINKEDIN_API_VERSION ?? DEFAULT_API_VERSION,
          'x-restli-protocol-version': '2.0.0',
        },
        body: JSON.stringify({
          author: `urn:li:person:${member}`,
          commentary: text,
          visibility: 'PUBLIC',
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        }),
      })
    } catch (error) {
      throw new PublishError(`LinkedIn did not answer: ${(error as Error).message}`, {
        created: 'unknown',
      })
    }
    const id = res.headers.get('x-restli-id')
    if (res.status === 201 && id) {
      return { externalUrl: `https://www.linkedin.com/feed/update/${id}/` }
    }
    const detail = (await res.text().catch(() => '')).slice(0, 300)
    if (res.status === 401) throw reconnect(401)
    if (res.status >= 400 && res.status < 500) {
      throw new PublishError(`LinkedIn refused the post: HTTP ${res.status} ${detail}`, {
        created: false,
        retryable: res.status === 429,
      })
    }
    throw new PublishError(`LinkedIn answered HTTP ${res.status}; the post may exist`, {
      created: 'unknown',
    })
  }
}
