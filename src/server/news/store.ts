/**
 * The news agent: reads the project's feeds, Hacker News and Reddit for stories on the topics of
 * its content strategy, keeps each story once, and ranks them for the X and LinkedIn agents, whose
 * posts still go through the approval queue. Hacker News is only read, never posted to (its rules forbid generated text),
 * through the Algolia search API; Reddit through its official API. Nothing reads a site with a
 * signed-in browser session.
 */
import { and, desc, eq, gte, sql } from 'drizzle-orm'
import { screenedFetch } from 'loopzero-agents/tools'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { documents, newsItems, newsSources } from '../db/schema'
import { redditClient, redditConfig, type RedditThread } from '../reddit/client'

import { canonicalUrl, clusterNews } from './dedupe'
import { parseFeed } from './feeds'
import { rankStories, topicWords, type RankedStory } from './score'
import { readSummary } from './read-summary'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
type Reddit = { search: (query: string) => Promise<RedditThread[]> }

/** Stories older than this are not news; they are neither stored nor ranked. */
const NEWS_DAYS = 7
/** A source is reported after this many failed reads in a row, as the n8n news digest does. */
export const FAILURES_TO_REPORT = 5
/** The topic words searched on Hacker News and Reddit, one search each. */
const SEARCH_WORDS = 5

type Story = { title: string; url: string; summary: string; publishedAt: Date }

const log = (msg: string, fields: Record<string, unknown>) =>
  console.error(JSON.stringify({ level: 'error', msg, ...fields }))

async function strategyOf(db: Database, projectId: string): Promise<string> {
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, 'content-strategy')))
  if (doc?.state !== 'ready') {
    throw new Error('The content strategy is not written yet: run the strategy agent first')
  }
  return doc.content
}

/** Adds an RSS or Atom feed to read; adding it twice keeps one. */
export async function addFeed(db: Database, projectId: string, feedUrl: string) {
  const target = new URL(feedUrl).toString()
  const [row] = await db
    .insert(newsSources)
    .values({ projectId, kind: 'rss', target })
    .onConflictDoUpdate({
      target: [newsSources.projectId, newsSources.kind, newsSources.target],
      set: { target },
    })
    .returning()
  return row!
}

export async function removeFeed(db: Database, projectId: string, sourceId: string) {
  const [row] = await db
    .delete(newsSources)
    .where(
      and(
        eq(newsSources.id, sourceId),
        eq(newsSources.projectId, projectId),
        eq(newsSources.kind, 'rss'),
      ),
    )
    .returning()
  return row
}

export async function listSources(db: Database, projectId: string) {
  return db
    .select()
    .from(newsSources)
    .where(eq(newsSources.projectId, projectId))
    .orderBy(newsSources.createdAt)
}

async function readFeed(target: string, fetch: Fetch): Promise<Story[]> {
  const res = await fetch(target)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return parseFeed(await res.text()).flatMap((item) =>
    item.publishedAt ? [{ ...item, publishedAt: item.publishedAt }] : [],
  )
}

type HnHit = {
  objectID: string
  title?: string | null
  url?: string | null
  story_text?: string | null
  created_at: string
}

async function readHackerNews(words: string[], since: Date, fetch: Fetch): Promise<Story[]> {
  const stories: Story[] = []
  for (const word of words) {
    const params = new URLSearchParams({
      query: word,
      tags: 'story',
      numericFilters: `created_at_i>${Math.floor(since.getTime() / 1000)}`,
      hitsPerPage: '50',
    })
    const res = await fetch(`https://hn.algolia.com/api/v1/search_by_date?${params}`)
    if (!res.ok) throw new Error(`HTTP ${res.status} searching "${word}"`)
    const { hits } = (await res.json()) as { hits?: HnHit[] }
    for (const hit of hits ?? []) {
      if (!hit.title) continue
      stories.push({
        title: hit.title,
        // An Ask HN or Show HN without a link is the discussion itself.
        url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
        summary: (hit.story_text ?? '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
        publishedAt: new Date(hit.created_at),
      })
    }
  }
  return stories
}

async function readReddit(words: string[], reddit: Reddit): Promise<Story[]> {
  const stories: Story[] = []
  for (const word of words) {
    for (const thread of await reddit.search(word)) {
      stories.push({
        title: thread.title,
        url: thread.url,
        summary: thread.text.replace(/\s+/g, ' ').trim().slice(0, 500),
        publishedAt: thread.createdAt,
      })
    }
  }
  return stories
}

/** The Reddit reader, or null when the app keys are not set. */
function defaultReddit(env: NodeJS.ProcessEnv): Reddit | null {
  return 'missing' in redditConfig(env) ? null : redditClient({ env })
}

/**
 * One run of the news agent. Each source is read on its own: one that fails is counted and logged,
 * the others still count, and a source that failed five times in a row is named in the result.
 */
export async function runNews(
  projectId: string,
  { db, signal }: TaskContext,
  deps: { fetch?: Fetch; reddit?: Reddit | null; now?: Date; env?: NodeJS.ProcessEnv } = {},
): Promise<string> {
  const now = deps.now ?? new Date()
  const fetch: Fetch = deps.fetch ?? ((url, init) => screenedFetch(url, { ...init, signal }))
  const reddit = deps.reddit === undefined ? defaultReddit(deps.env ?? process.env) : deps.reddit
  const words = topicWords(await strategyOf(db, projectId)).slice(0, SEARCH_WORDS)
  if (!words.length) throw new Error('The content strategy names no topic to look for')
  const since = new Date(now.getTime() - NEWS_DAYS * 86_400_000)

  for (const kind of ['hn', ...(reddit ? ['reddit'] : [])]) {
    await db.insert(newsSources).values({ projectId, kind, target: 'topics' }).onConflictDoNothing()
  }
  const sources = (await listSources(db, projectId)).filter((s) => s.kind !== 'reddit' || reddit)

  let added = 0
  const reported: string[] = []
  for (const source of sources) {
    let stories: Story[]
    try {
      stories =
        source.kind === 'rss'
          ? await readFeed(source.target, fetch)
          : source.kind === 'hn'
            ? await readHackerNews(words, since, fetch)
            : await readReddit(words, reddit!)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      const [row] = await db
        .update(newsSources)
        .set({ failures: sql`${newsSources.failures} + 1`, lastError: reason })
        .where(eq(newsSources.id, source.id))
        .returning()
      log('news.source', { projectId, kind: source.kind, target: source.target, reason })
      if (row!.failures >= FAILURES_TO_REPORT) {
        const name = source.kind === 'rss' ? source.target : source.kind
        reported.push(`${name} failed ${row!.failures} times in a row: ${reason}.`)
      }
      continue
    }
    await db
      .update(newsSources)
      .set({ failures: 0, lastError: null, lastReadAt: now })
      .where(eq(newsSources.id, source.id))
    const label = source.kind === 'rss' ? `rss:${new URL(source.target).host}` : source.kind
    const fresh = stories.flatMap((story) => {
      if (story.publishedAt < since || story.publishedAt > now) return []
      try {
        return [{ ...story, url: canonicalUrl(story.url) }]
      } catch {
        // A link that is not a web address is not a story anyone can open.
        return []
      }
    })
    if (!fresh.length) continue
    const rows = await db
      .insert(newsItems)
      .values(
        fresh.map((story) => ({
          projectId,
          url: story.url,
          title: story.title.slice(0, 500),
          summary: story.summary.slice(0, 1000),
          source: label,
          publishedAt: story.publishedAt,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: newsItems.id })
    added += rows.length
  }
  return [
    readSummary(sources.length, added),
    ...reported,
    ...(reddit ? [] : ['Reddit is not configured, so it was not read.']),
  ].join(' ')
}

/** The week's stories on the project's topics, each story once with every source that carries it. */
export async function topNews(
  db: Database,
  projectId: string,
  now = new Date(),
  limit = 10,
  /** Addresses already reported: a story carried by any of them is left out before the cut. */
  reported: ReadonlySet<string> = new Set(),
): Promise<RankedStory[]> {
  const strategy = await strategyOf(db, projectId)
  const rows = await db
    .select()
    .from(newsItems)
    .where(
      and(
        eq(newsItems.projectId, projectId),
        gte(newsItems.publishedAt, new Date(now.getTime() - NEWS_DAYS * 86_400_000)),
      ),
    )
    .orderBy(desc(newsItems.publishedAt))
    .limit(1000)
  const groups = clusterNews(rows.map((r) => ({ ...r, summary: r.summary || undefined }))).filter(
    (group) => !group.some((item) => reported.has(item.url)),
  )
  const stories = groups.map((group) => {
    const first = [...group].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime())[0]!
    return {
      title: first.title,
      summary: group.map((g) => g.summary ?? '').find(Boolean) ?? '',
      url: first.url,
      sources: [...new Set(group.map((g) => g.source))],
      publishedAt: first.publishedAt,
    }
  })
  return rankStories(stories, { words: topicWords(strategy), now }).slice(0, limit)
}

/** Thrown when an address given as a feed does not answer with RSS or Atom. */
export class NotAFeedError extends Error {
  override readonly name = 'NotAFeedError'
}

/** Reads the feed once before keeping it, so a wrong address is refused while the owner is there. */
export async function addCheckedFeed(
  db: Database,
  projectId: string,
  feedUrl: string,
  fetch: Fetch = (url) => screenedFetch(url),
) {
  try {
    await readFeed(new URL(feedUrl).toString(), fetch)
  } catch (error) {
    throw new NotAFeedError(
      `${feedUrl} cannot be read as a feed: ${error instanceof Error ? error.message : error}`,
    )
  }
  return addFeed(db, projectId, feedUrl)
}

/** What the panel shows: the ranked stories and every source with its state. */
export async function newsView(db: Database, projectId: string, now = new Date()) {
  const [doc] = await db
    .select({ state: documents.state })
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, 'content-strategy')))
  const strategyReady = doc?.state === 'ready'
  return {
    strategyReady,
    stories: strategyReady ? await topNews(db, projectId, now) : [],
    sources: (await listSources(db, projectId)).map((s) => ({
      id: s.id,
      kind: s.kind,
      target: s.target,
      failures: s.failures,
      lastError: s.lastError,
      lastReadAt: s.lastReadAt?.toISOString() ?? null,
    })),
  }
}
