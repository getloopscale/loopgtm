/**
 * The owner's own posts on X, read through `GET /2/users/{id}/tweets`, the endpoint X prices as an
 * owned read. X's documentation names the fields parameter `tweet.fields` in its fields guide and
 * `post.fields` on the endpoint page, so a refusal that names the parameter is asked once more
 * with the other name.
 */
type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export class XReadError extends Error {
  override readonly name = 'XReadError'
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export type OwnPost = {
  id: string
  text: string
  created_at?: string
  referenced_tweets?: { type: string; id: string }[]
  public_metrics?: Record<string, number>
}

const FIELD_PARAMS = ['tweet.fields', 'post.fields'] as const

/** The account's posts since `from`, newest first, across at most `pages` pages of 100. */
export async function ownPosts(opts: {
  token: string
  accountId: string
  from: Date
  fields: string[]
  fetch: Fetch
  pages?: number
}): Promise<OwnPost[]> {
  const posts: OwnPost[] = []
  let next: string | undefined
  let param: (typeof FIELD_PARAMS)[number] = FIELD_PARAMS[0]
  for (let page = 0; page < (opts.pages ?? 1); page++) {
    const url = new URL(`https://api.x.com/2/users/${opts.accountId}/tweets`)
    url.searchParams.set('max_results', '100')
    url.searchParams.set('start_time', opts.from.toISOString())
    if (opts.fields.length) url.searchParams.set(param, opts.fields.join(','))
    if (next) url.searchParams.set('pagination_token', next)
    const res = await opts.fetch(url.toString(), {
      headers: { authorization: `Bearer ${opts.token}` },
    })
    if (res.status === 400 && page === 0 && param === FIELD_PARAMS[0] && opts.fields.length) {
      const detail = await res.text().catch(() => '')
      if (detail.includes(param)) {
        param = FIELD_PARAMS[1]
        page--
        continue
      }
      throw new XReadError(`X refused the read of the account's posts: HTTP 400 ${detail}`, 400)
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300)
      throw new XReadError(
        `X refused the read of the account's posts: HTTP ${res.status} ${detail}`.trim(),
        res.status,
      )
    }
    const body = (await res.json()) as { data?: OwnPost[]; meta?: { next_token?: string } }
    posts.push(...(body.data ?? []))
    next = body.meta?.next_token
    if (!next) break
  }
  return posts
}
