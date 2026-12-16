/**
 * The owner's X account, connected once so approved cards on the `x` channel publish as the owner
 * (module 13), through the official API v2 with OAuth 2.0 and PKCE. The tokens live
 * in the LoopZero credential file `x.json` (0600), never in the database. An X access token lasts
 * two hours, so it is refreshed with the refresh token that the `offline.access` scope grants.
 *
 * X has no idempotency key for creating a post. A post whose answer never arrived is therefore
 * never sent again blindly: the publisher reads the account's own recent posts to learn whether it
 * went out, and only a post proven absent counts as not created.
 */
import { createHash, randomBytes } from 'node:crypto'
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

import { splitThread } from '../../shared/limits'
import { cookieValue, publicOrigin, redirect, stateCookie } from '../oauth-state'
import { PublishError, type Publisher } from '../queue/publish'

import { uploadCardMedia, type XMediaDeps } from './x-media'
import { ownPosts } from './x-posts'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>
/** `account` names an X account connected beside the first one; without it, the first one. */
type Deps = { env?: NodeJS.ProcessEnv; fetch?: Fetch; now?: () => number; account?: string }

export const X_STORE: CredentialStoreConfig = {
  home: homedir(),
  dirName: '.loopzero',
  fileName: 'x.json',
  homeEnvVar: 'LOOPZERO_AUTH_HOME',
}

/**
 * The credential file of an X account. The first account connected keeps `x.json`; each other one,
 * such as a bot's own account, gets `x-<user name>.json` beside it, so connecting it never replaces
 * the first.
 */
export function xStoreOf(account?: string): CredentialStoreConfig {
  return account ? { ...X_STORE, fileName: `x-${account}.json` } : X_STORE
}

const OTHER_FILE = /^x-([a-z0-9_]{1,15})\.json$/

/** The user names of the X accounts connected beside the first one, read from their files. */
export function xOtherAccounts(env: NodeJS.ProcessEnv = process.env): string[] {
  const dir = dirname(authFilePath(X_STORE, env))
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .flatMap((file) => OTHER_FILE.exec(file)?.[1] ?? [])
    .sort()
}

/** The account named in `deps`, said for a message: the first one has no name here. */
const named = (deps: Deps) => (deps.account ? `@${deps.account}` : 'X')

export const X_STATE_COOKIE = 'loopgtm_x_state'
const CALLBACK = '/api/connect/x/callback'
const API = 'https://api.x.com/2'
const TOKEN_URL = `${API}/oauth2/token`
/** Post, read posts and upload files as the owner; `offline.access` is what grants a refresh token. */
const SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'media', 'offline.access']
/** Refresh a minute before expiry, so a call never leaves with a dead token. */
const SKEW_MS = 60_000
/** How far back to look for a post whose answer was lost: the request left moments ago. */
const LOST_ANSWER_LOOKBACK_MS = 10 * 60_000
/** How far back to look for posts of an earlier attempt, which may have been days ago. */
const EARLIER_ATTEMPT_LOOKBACK_MS = 7 * 86_400_000

type Config = { clientId: string; clientSecret: string; redirectUri: string }

function xConfig(env: NodeJS.ProcessEnv): { config: Config } | { missing: string[] } {
  const missing = ['X_CLIENT_ID', 'X_CLIENT_SECRET'].filter((k) => !env[k])
  if (missing.length) return { missing }
  return {
    config: {
      clientId: env.X_CLIENT_ID!,
      clientSecret: env.X_CLIENT_SECRET!,
      redirectUri: `${publicOrigin(env)}${CALLBACK}`,
    },
  }
}

const cookieFor = (value: string, maxAge: number, config: Config) =>
  stateCookie(X_STATE_COOKIE, value, {
    path: CALLBACK,
    maxAge,
    secure: config.redirectUri.startsWith('https://'),
  })

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

/**
 * `GET /api/connect/x`: off to X's consent screen. The PKCE verifier stays in the state cookie, on
 * the callback path only; X sees only its hash.
 */
export function startXConnect(env: NodeJS.ProcessEnv = process.env): Response {
  const found = xConfig(env)
  if ('missing' in found) {
    return Response.json({ error: 'x_not_configured', missing: found.missing }, { status: 503 })
  }
  const { config } = found
  const state = generateOAuthState()
  const verifier = randomBytes(32).toString('base64url')
  const url = new URL('https://x.com/i/oauth2/authorize')
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', config.redirectUri)
  url.searchParams.set('scope', SCOPES.join(' '))
  url.searchParams.set('state', state)
  url.searchParams.set('code_challenge', challengeOf(verifier))
  url.searchParams.set('code_challenge_method', 'S256')
  return redirect(
    url.toString(),
    new Headers({ 'set-cookie': cookieFor(`${state}.${verifier}`, 600, config) }),
  )
}

type TokenAnswer = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

/** A refused or failed token request; `status` 400 or 401 means the grant itself is no good. */
export class XTokenError extends Error {
  override readonly name = 'XTokenError'
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** X's token endpoint, as a confidential client: the app secret goes in HTTP Basic. */
async function postToken(
  body: Record<string, string>,
  config: Config,
  fetch: Fetch,
): Promise<TokenAnswer & { access_token: string }> {
  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      authorization: `Basic ${basic}`,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new URLSearchParams({ ...body, client_id: config.clientId }).toString(),
  })
  const answer = (await res.json().catch(() => ({}))) as TokenAnswer
  if (!res.ok || !answer.access_token) {
    const reason = [answer.error, answer.error_description].filter(Boolean).join(': ')
    throw new XTokenError(`X token request failed: ${reason || `HTTP ${res.status}`}`, res.status)
  }
  return { ...answer, access_token: answer.access_token }
}

/** `GET /api/connect/x/callback`: checks the state, trades the code, keeps the tokens. */
export async function finishXConnect(request: Request, deps: Deps = {}): Promise<Response> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  const found = xConfig(env)
  if ('missing' in found) return redirect('/setup?x=not_configured')
  const { config } = found
  const headers = new Headers({ 'set-cookie': cookieFor('', 0, config) })
  const query = new URL(request.url).searchParams
  const [state = '', verifier = ''] = cookieValue(request, X_STATE_COOKIE).split('.')
  if (!verifier || !verifyOAuthState(query.get('state') ?? '', state)) {
    return redirect('/setup?x=state', headers)
  }
  if (query.get('error')) return redirect('/setup?x=denied', headers)
  const code = query.get('code')
  if (!code) return redirect('/setup?x=failed', headers)
  try {
    const answer = await postToken(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.redirectUri,
        code_verifier: verifier,
      },
      config,
      fetch,
    )
    if (!answer.refresh_token) {
      throw new Error('X returned no refresh token: the offline.access scope was not granted')
    }
    // A token that cannot read its own account would fail every post; refuse it now.
    const me = await fetch(`${API}/users/me`, {
      headers: { authorization: `Bearer ${answer.access_token}` },
    })
    const { data } = (await me.json().catch(() => ({}))) as {
      data?: { id?: string; username?: string }
    }
    if (!me.ok || !data?.id || !data.username) {
      throw new Error(`X users/me failed: HTTP ${me.status}`)
    }
    // The first account, or that same one again, keeps x.json; any other goes beside it.
    const first = readStoredOAuth(X_STORE, env)?.account_id
    const store = !first || first === data.id ? X_STORE : xStoreOf(data.username.toLowerCase())
    persistOAuthTokens(
      'x',
      {
        access: answer.access_token,
        refresh: answer.refresh_token,
        expires: now() + (answer.expires_in ?? 0) * 1000,
        accountId: data.id,
      },
      store,
      env,
    )
  } catch (error) {
    console.error(JSON.stringify({ event: 'x_connect_failed', message: (error as Error).message }))
    return redirect('/setup?x=failed', headers)
  }
  return redirect('/setup?x=connected', headers)
}

/** Whether X tokens are stored. */
export function xConnected(env: NodeJS.ProcessEnv = process.env): boolean {
  return readStoredOAuth(X_STORE, env) !== undefined
}

export class XNotConnectedError extends Error {
  override readonly name = 'XNotConnectedError'
  constructor(account?: string) {
    super(
      account
        ? `The X account @${account} is not connected: connect it on the Setup page while signed in to it on x.com`
        : 'X is not connected: connect it on the Setup page',
    )
  }
}

/** The user name of each connected account id, read once per process: an account keeps its id. */
const accountNames = new Map<string, string>()

/**
 * The user name, lowercase and without the @, of the X account the API connection posts as, or
 * null when X is not connected. A bot whose browser profile names another account posts from its
 * own Chrome instead (`social/x-browser-post.ts`).
 */
export async function xApiAccount(deps: Deps = {}): Promise<string | null> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const id = readStoredOAuth(X_STORE, env)?.account_id
  if (!id) return null
  const known = accountNames.get(id)
  if (known) return known
  const token = await xAccessToken(deps)
  const res = await fetch(`${API}/users/me`, { headers: { authorization: `Bearer ${token}` } })
  const { data } = (await res.json().catch(() => ({}))) as { data?: { username?: string } }
  if (!res.ok || !data?.username) {
    throw new XTokenError(
      `X users/me failed while reading the connected account: HTTP ${res.status}`,
      res.status,
    )
  }
  const name = data.username.toLowerCase()
  accountNames.set(id, name)
  return name
}

/**
 * Refreshes in flight, by credential file. X may rotate the refresh token on use, so two refreshes
 * with the same one could leave the second holding a dead token; concurrent callers share one.
 */
const refreshing = new Map<string, Promise<string>>()

/** A fresh access token for an X account, refreshed and written back near expiry. */
export async function xAccessToken(deps: Deps = {}): Promise<string> {
  const env = deps.env ?? process.env
  const now = deps.now ?? Date.now
  const store = xStoreOf(deps.account)
  const stored = readStoredOAuth(store, env)
  if (!stored) throw new XNotConnectedError(deps.account)
  if (stored.expires - SKEW_MS > now()) return stored.access
  // An expired token with nothing to refresh it is a connection that has to be made again.
  const { refresh: refreshWith } = stored
  if (refreshWith === undefined) throw new XNotConnectedError(deps.account)
  const key = authFilePath(store, env)
  const pending = refreshing.get(key)
  if (pending) return pending
  const refresh = refreshToken({ ...stored, refresh: refreshWith }, deps).finally(() =>
    refreshing.delete(key),
  )
  refreshing.set(key, refresh)
  return refresh
}

async function refreshToken(
  stored: { refresh: string; account_id?: string },
  deps: Deps,
): Promise<string> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  const found = xConfig(env)
  if ('missing' in found) {
    throw new Error(`X is not configured: ${found.missing.join(', ')} missing`)
  }
  const answer = await postToken(
    { grant_type: 'refresh_token', refresh_token: stored.refresh },
    found.config,
    fetch,
  )
  persistOAuthTokens(
    'x',
    {
      access: answer.access_token,
      // Kept when X sends no new one.
      refresh: answer.refresh_token ?? stored.refresh,
      expires: now() + (answer.expires_in ?? 0) * 1000,
      ...(stored.account_id ? { accountId: stored.account_id } : {}),
    },
    xStoreOf(deps.account),
    env,
  )
  return answer.access_token
}

const statusUrl = (id: string) => `https://x.com/i/status/${id}`

/**
 * Text as X shows it back: links become t.co, `&`, `<` and `>` come back as entities, and spacing
 * may differ. Two posts match when their text agrees once all of that is set aside.
 */
function comparable(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, '<link>')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

type TimelinePost = {
  id: string
  text: string
  referenced_tweets?: { type: string; id: string }[]
}

/**
 * The owner's posts since `from`, oldest first, or `undefined` when X could not be read. A read
 * never creates anything, so its failure only means the question stays open.
 */
async function recentPosts(
  token: string,
  accountId: string,
  from: Date,
  fetch: Fetch,
): Promise<TimelinePost[] | undefined> {
  try {
    const posts = await ownPosts({
      token,
      accountId,
      from,
      fields: ['created_at', 'referenced_tweets'],
      fetch,
    })
    return posts.reverse()
  } catch {
    return undefined
  }
}

/** The post among `timeline` that is `text` and, when X says so, replies to `parent`. */
function findPost(
  timeline: TimelinePost[],
  text: string,
  parent: string | undefined,
): string | undefined {
  const wanted = comparable(text)
  return timeline.find((post) => {
    if (comparable(post.text) !== wanted) return false
    const repliedTo = post.referenced_tweets?.find((r) => r.type === 'replied_to')?.id
    return parent === undefined ? !repliedTo : !repliedTo || repliedTo === parent
  })?.id
}

/**
 * Posts a card on the owner's X account: one post, or a thread whose posts each reply to the one
 * before. Only a refusal of the first post proves nothing was created. A post whose answer was lost
 * is looked up on the account; found, the thread goes on, proven absent, it was not created, and
 * when the account cannot be read the card goes to "needs check". A later attempt starts by
 * skipping the posts an earlier one already put out, so a thread is never posted twice.
 */
/** How long the page of a blog article gets to answer before the summary is held back. */
const LIVE_CHECK_TIMEOUT_MS = 15_000

/**
 * Refuses to post a summary whose blog article is not on the site yet. Approving the blog card only
 * opens a pull request, so a summary approved before the merge would link a missing page. Nothing is
 * sent, and the owner approves the card again once the article answers.
 */
async function checkLive(url: string, fetch: NonNullable<Deps['fetch']>) {
  let status: number | string
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(LIVE_CHECK_TIMEOUT_MS),
    })
    status = res.status
  } catch (error) {
    status = error instanceof Error ? error.message : String(error)
  }
  if (typeof status === 'number' && status < 400) return
  throw new PublishError(
    `The article ${url} is not live yet (${typeof status === 'number' ? `HTTP ${status}` : status}): merge its pull request on the site, then approve this card again`,
    { created: false, retryable: false },
  )
}

export function xPublisher(deps: Deps & Pick<XMediaDeps, 'load' | 'sleep'> = {}): Publisher {
  return async (card) => {
    const env = deps.env ?? process.env
    const fetch = deps.fetch ?? globalThis.fetch
    const now = deps.now ?? Date.now
    let token: string
    try {
      token = await xAccessToken(deps)
    } catch (error) {
      if (error instanceof XNotConnectedError) {
        throw new PublishError(error.message, { created: false, retryable: false })
      }
      const refused = error instanceof XTokenError && [400, 401].includes(error.status)
      throw new PublishError(
        refused
          ? `${(error as Error).message}: connect ${named(deps)} again on the Setup page`
          : `X token refresh failed: ${(error as Error).message}`,
        { created: false, retryable: !refused },
      )
    }
    const accountId = readStoredOAuth(xStoreOf(deps.account), env)?.account_id
    if (!accountId) {
      throw new PublishError(
        `The stored X account has no id: connect ${named(deps)} again on the Setup page`,
        {
          created: false,
          retryable: false,
        },
      )
    }
    const article = card.payload?.article
    if (typeof article === 'string' && card.attempt === 1) {
      await checkLive(article, fetch)
    }
    const posts = splitThread(card.body)
    const out: string[] = []
    const alreadyOut = () => (out.length ? `. Already out: ${out.map(statusUrl).join(', ')}` : '')
    /** Nothing created when nothing is out yet; otherwise part of the thread is on X. */
    const stop = (message: string, retryable = true) =>
      new PublishError(`${message}${alreadyOut()}`, {
        created: out.length ? 'unknown' : false,
        retryable,
      })

    if (card.attempt > 1) {
      const timeline = await recentPosts(
        token,
        accountId,
        new Date(now() - EARLIER_ATTEMPT_LOOKBACK_MS),
        fetch,
      )
      if (!timeline) {
        throw new PublishError(
          'X could not be read to check what an earlier attempt put out, so nothing was sent',
          { created: 'unknown' },
        )
      }
      for (const text of posts) {
        const id = findPost(timeline, text, out.at(-1))
        if (!id) break
        out.push(id)
      }
    }

    // The files go on the first post; once that one is out, there is nothing left to attach.
    const mediaIds = out.length
      ? []
      : await uploadCardMedia(card.media, { token, fetch, load: deps.load, sleep: deps.sleep })

    for (let i = out.length; i < posts.length; i++) {
      const label = `post ${i + 1} of ${posts.length}`
      const parent = out.at(-1)
      let res: Response | undefined
      let lost: string | undefined
      try {
        res = await fetch(`${API}/tweets`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            text: posts[i],
            ...(i === 0 && mediaIds.length ? { media: { media_ids: mediaIds } } : {}),
            ...(parent ? { reply: { in_reply_to_tweet_id: parent } } : {}),
          }),
        })
      } catch (error) {
        lost = `X did not answer ${label}: ${(error as Error).message}`
      }
      if (res && res.status === 201) {
        const { data } = (await res.json().catch(() => ({}))) as { data?: { id?: string } }
        if (!data?.id) {
          throw new PublishError(`X created ${label} but sent no id${alreadyOut()}`, {
            created: 'unknown',
          })
        }
        out.push(data.id)
        continue
      }
      if (res && res.status >= 400 && res.status < 500) {
        const detail = (await res.text().catch(() => '')).slice(0, 300)
        if (res.status === 401) {
          throw stop(`X refused the token (HTTP 401): connect X again on the Setup page`, false)
        }
        throw stop(`X refused ${label}: HTTP ${res.status} ${detail}`.trim(), res.status === 429)
      }
      lost ??= `X answered HTTP ${res!.status} to ${label}`
      // The post may exist: look for it before deciding anything.
      const timeline = await recentPosts(
        token,
        accountId,
        new Date(now() - LOST_ANSWER_LOOKBACK_MS),
        fetch,
      )
      if (!timeline) {
        throw new PublishError(
          `${lost}, and the account could not be read to check${alreadyOut()}`,
          {
            created: 'unknown',
          },
        )
      }
      const id = findPost(timeline, posts[i]!, parent)
      if (!id) throw stop(`${lost}, and the post is not on the account`)
      out.push(id)
    }
    return { externalUrl: statusUrl(out[0]!) }
  }
}
