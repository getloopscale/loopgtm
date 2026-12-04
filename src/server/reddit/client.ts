/**
 * Reads Reddit for the community agent (module 16 of docs/SPEC.md): thread search and subreddit
 * rules, with an app-only token. It never posts; a person publishes every reply.
 */
type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const KEYS = ['REDDIT_CLIENT_ID', 'REDDIT_CLIENT_SECRET', 'REDDIT_USERNAME'] as const

export type RedditConfig = { clientId: string; clientSecret: string; username: string }

export function redditConfig(
  env: NodeJS.ProcessEnv = process.env,
): { config: RedditConfig } | { missing: string[] } {
  const missing = KEYS.filter((k) => !env[k])
  if (missing.length) return { missing: [...missing] }
  return {
    config: {
      clientId: env.REDDIT_CLIENT_ID!,
      clientSecret: env.REDDIT_CLIENT_SECRET!,
      username: env.REDDIT_USERNAME!,
    },
  }
}

export type RedditThread = {
  id: string
  subreddit: string
  title: string
  text: string
  url: string
  createdAt: Date
  comments: number
  /** False for a locked or archived thread, where no reply can be posted. */
  open: boolean
}

type Listing = {
  data?: {
    children?: {
      data: {
        id: string
        subreddit: string
        title: string
        selftext?: string
        permalink: string
        created_utc: number
        num_comments: number
        locked?: boolean
        archived?: boolean
      }
    }[]
  }
}

/** A Reddit reader. `search` looks at the last week, newest first. */
export function redditClient(deps: { env?: NodeJS.ProcessEnv; fetch?: Fetch } = {}) {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const found = redditConfig(env)
  if ('missing' in found) {
    throw new Error(`Reddit is not configured: ${found.missing.join(', ')} missing`)
  }
  const { config } = found
  // Reddit asks every client for "<platform>:<app id>:<version> (by /u/<username>)".
  const userAgent = `web:loopgtm:${env.npm_package_version ?? '0'} (by /u/${config.username})`
  let token: { value: string; until: number } | undefined

  async function accessToken(): Promise<string> {
    if (token && token.until > Date.now()) return token.value
    const res = await fetch('https://www.reddit.com/api/v1/access_token', {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': userAgent,
      },
      body: 'grant_type=client_credentials',
    })
    const answer = (await res.json().catch(() => ({}))) as {
      access_token?: string
      expires_in?: number
    }
    if (!res.ok || !answer.access_token) {
      throw new Error(`Reddit refused the app token: HTTP ${res.status}`)
    }
    token = {
      value: answer.access_token,
      until: Date.now() + Math.max(0, (answer.expires_in ?? 3600) - 60) * 1000,
    }
    return token.value
  }

  async function get<T>(path: string): Promise<T> {
    const res = await fetch(`https://oauth.reddit.com${path}`, {
      headers: { authorization: `Bearer ${await accessToken()}`, 'user-agent': userAgent },
    })
    if (!res.ok) throw new Error(`Reddit answered HTTP ${res.status} for ${path.split('?')[0]}`)
    return (await res.json()) as T
  }

  return {
    async search(query: string, limit = 25): Promise<RedditThread[]> {
      const params = new URLSearchParams({
        q: query,
        sort: 'new',
        t: 'week',
        type: 'link',
        limit: String(limit),
      })
      const listing = await get<Listing>(`/search?${params}`)
      return (listing.data?.children ?? []).map(({ data }) => ({
        id: data.id,
        subreddit: data.subreddit,
        title: data.title,
        text: data.selftext ?? '',
        url: `https://www.reddit.com${data.permalink}`,
        createdAt: new Date(data.created_utc * 1000),
        comments: data.num_comments,
        open: !data.locked && !data.archived,
      }))
    },

    /** The subreddit's rules, one line each: what the reply has to respect. */
    async rules(subreddit: string): Promise<string[]> {
      const answer = await get<{ rules?: { short_name: string; description?: string }[] }>(
        `/r/${encodeURIComponent(subreddit)}/about/rules`,
      )
      return (answer.rules ?? []).map((r) =>
        r.description ? `${r.short_name}: ${r.description.trim()}` : r.short_name,
      )
    },
  }
}

export type RedditClient = ReturnType<typeof redditClient>
