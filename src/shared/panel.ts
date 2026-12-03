/**
 * What the server answers and the interface reads, typed once for both. Dates travel as ISO 8601 strings,
 * because that is what JSON carries.
 */

/** A site LoopGTM works on, as `GET /api/projects` lists it. */
export type ProjectView = {
  id: string
  name: string
  /** The site's origin with a trailing slash. */
  siteUrl: string
  createdAt: string
}

/** One page of a project's sitemap, as the last crawl that reached it saw it. */
export type PageView = {
  id: string
  url: string
  /** The HTTP status of the last fetch, or null when the fetch itself failed. */
  status: number | null
  title: string | null
  description: string | null
  headingCount: number
  /** Why the last fetch failed, when it did. */
  error: string | null
  lastCrawledAt: string
}

/** The state of a crawl run, as the crawl job writes it. */
export type CrawlState = 'running' | 'done' | 'failed'

/** One crawl of a project, with what it found. */
export type CrawlRunView = {
  id: string
  state: CrawlState
  startedAt: string
  finishedAt: string | null
  error: string | null
  pagesFound: number
  pagesNew: number
  pagesChanged: number
  pagesUnchanged: number
  pagesFailed: number
}

/** What `GET /api/projects/:id/pages` answers: every crawled page and the last crawl run, if any. */
export type ProjectPagesView = {
  pages: PageView[]
  lastRun: CrawlRunView | null
}

/** Where the device login of the ChatGPT subscription is. */
export type ChatgptLogin =
  | { status: 'idle' }
  | { status: 'waiting'; userCode: string; verificationUri: string }
  | { status: 'error'; message: string }

/** What `GET /api/panel/chatgpt` answers. */
export type ChatgptConnection = { connected: boolean; login: ChatgptLogin }

/** The things LoopGTM needs before it can work, in the order the setup page lists them. */
export type SetupItemId = 'chatgpt' | 'project'

export type SetupItem = { id: SetupItemId; status: 'ok' | 'missing' }

export type SetupReport = { ready: boolean; items: SetupItem[] }
