/**
 * What LoopGTM reads from GitHub about a followed repository: its releases, its stars and forks, and
 * its traffic. Releases, stars and forks are public. Traffic (views, clones, referrers) needs a token
 * with write access to the repository and the Administration read permission, and GitHub keeps it
 * for 14 days only: https://docs.github.com/en/rest/metrics/traffic
 */
type Fetch = (url: string, init?: RequestInit) => Promise<Response>

const API = 'https://api.github.com'

/** The permission GitHub asks of a token before it shows a repository's traffic. */
export const TRAFFIC_PERMISSION =
  'GitHub shows traffic only to a token with write access to the repository and the Administration read permission'

/** GitHub answered with an error, or did not answer; `status` is 0 when no answer arrived. */
export class GitHubReadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'GitHubReadError'
  }
}

const OWNER = /^[a-z0-9](?:[a-z0-9-]{0,38})$/
const NAME = /^[a-z0-9._-]{1,100}$/

/** `owner/name` in lower case, from that form or from the repository's address; null otherwise. */
export function repoName(input: string): string | null {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?github\.com\//, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
  if (/^[a-z]+:\/\//.test(text)) return null
  const parts = text.split('/')
  if (parts.length !== 2) return null
  const [owner, name] = parts as [string, string]
  return OWNER.test(owner) && NAME.test(name) && name !== '.' && name !== '..'
    ? `${owner}/${name}`
    : null
}

export type GitHubRelease = {
  id: number
  tag_name: string
  name: string | null
  html_url: string
  body: string | null
  draft: boolean
  prerelease: boolean
  published_at: string | null
}

export type DayCount = { day: string; count: number; uniques: number }
export type Referrer = { referrer: string; views: number; viewers: number }

export function githubApi(deps: { token?: string; fetch?: Fetch } = {}) {
  const doFetch = deps.fetch ?? fetch
  const get = async <T>(path: string, traffic = false): Promise<T> => {
    const url = `${API}${path}`
    let res: Response
    try {
      res = await doFetch(url, {
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          ...(deps.token ? { authorization: `Bearer ${deps.token}` } : {}),
        },
      })
    } catch (error) {
      throw new GitHubReadError(
        `GitHub did not answer GET ${url}: ${error instanceof Error ? error.message : String(error)}`,
        0,
      )
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string }
      const why =
        traffic && (res.status === 403 || res.status === 404) ? `${TRAFFIC_PERMISSION}. ` : ''
      throw new GitHubReadError(
        `${why}GitHub answered ${res.status} to GET ${url}: ${body.message ?? ''}`.trim(),
        res.status,
      )
    }
    return (await res.json()) as T
  }
  const days = (rows: { timestamp: string; count: number; uniques: number }[]): DayCount[] =>
    rows.map((r) => ({ day: r.timestamp.slice(0, 10), count: r.count, uniques: r.uniques }))

  return {
    /** The 30 most recent releases, newest first. */
    releases: (repo: string) => get<GitHubRelease[]>(`/repos/${repo}/releases?per_page=30`),
    async counts(repo: string) {
      const data = await get<{ stargazers_count: number; forks_count: number }>(`/repos/${repo}`)
      return { stars: data.stargazers_count, forks: data.forks_count }
    },
    async views(repo: string) {
      const data = await get<{ views: Parameters<typeof days>[0] }>(
        `/repos/${repo}/traffic/views`,
        true,
      )
      return days(data.views)
    },
    async clones(repo: string) {
      const data = await get<{ clones: Parameters<typeof days>[0] }>(
        `/repos/${repo}/traffic/clones`,
        true,
      )
      return days(data.clones)
    },
    async referrers(repo: string): Promise<Referrer[]> {
      const data = await get<{ referrer: string; count: number; uniques: number }[]>(
        `/repos/${repo}/traffic/popular/referrers`,
        true,
      )
      return data.map((r) => ({ referrer: r.referrer, views: r.count, viewers: r.uniques }))
    },
  }
}

export type GitHubApi = ReturnType<typeof githubApi>
