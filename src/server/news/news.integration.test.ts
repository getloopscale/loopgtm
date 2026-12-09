import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import type { RedditThread } from '../reddit/client'

import { addCheckedFeed, addFeed, newsView, NotAFeedError, runNews, topNews } from './store'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-05T12:00:00Z')
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000)

const FEED = 'https://blog.example/feed.xml'
const rss = `<rss version="2.0"><channel>
  <item><title>Agent runtime ships sandboxes</title><link>https://news.example/runtime?utm_source=rss</link>
    <pubDate>${hoursAgo(5).toUTCString()}</pubDate><description>Agent hosting gets cheaper.</description></item>
  <item><title>Old agent story</title><link>https://news.example/old</link>
    <pubDate>${hoursAgo(24 * 30).toUTCString()}</pubDate></item>
</channel></rss>`
const hn = {
  hits: [
    {
      objectID: '1',
      title: 'Agent runtime ships sandboxes',
      url: 'https://news.example/runtime',
      created_at: hoursAgo(4).toISOString(),
    },
    {
      objectID: '2',
      title: 'Ask HN: agent hosting?',
      url: null,
      created_at: hoursAgo(3).toISOString(),
    },
  ],
}
const thread = (title: string): RedditThread => ({
  id: 't1',
  subreddit: 'selfhosted',
  title,
  text: 'Which agent hosting do you use?',
  url: 'https://www.reddit.com/r/selfhosted/comments/t1/x/',
  createdAt: hoursAgo(2),
  comments: 3,
  open: true,
})

describe.skipIf(!url)('the news agent in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })
  let feedUp = true
  const fetch = async (address: string) => {
    if (address === FEED) {
      return feedUp ? new Response(rss) : new Response('gone', { status: 404 })
    }
    if (address.startsWith('https://hn.algolia.com/api/v1/search_by_date?'))
      return Response.json(hn)
    throw new Error(`unexpected ${address}`)
  }
  const reddit = { search: async () => [thread('Agent hosting for a side project')] }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'News', siteUrl: `https://news-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    await db.insert(schema.documents).values({
      projectId,
      kind: 'content-strategy',
      state: 'ready',
      content:
        '## Agent hosting\nGap: Where do I run an agent?\nPlan: A guide to the agent runtime.',
    })
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('reads the feeds, Hacker News and Reddit, and keeps each story once', async () => {
    await addFeed(db, projectId, FEED)
    expect(await runNews(projectId, ctx(), { fetch, reddit, now })).toBe(
      'Read 3 sources: 4 new stories.',
    )
    expect(await runNews(projectId, ctx(), { fetch, reddit, now })).toBe(
      'Read 3 sources: 0 new stories.',
    )
    const items = await db
      .select()
      .from(schema.newsItems)
      .where(eq(schema.newsItems.projectId, projectId))
    expect(items.map((i) => [i.source, i.url]).sort()).toEqual(
      [
        ['hn', 'https://news.ycombinator.com/item?id=2'],
        ['hn', 'https://news.example/runtime'],
        ['reddit', 'https://reddit.com/r/selfhosted/comments/t1/x'],
        ['rss:blog.example', 'https://news.example/runtime'],
      ].sort(),
    )
  })

  it('ranks the stories on the topics, and a story two sources carry is confirmed', async () => {
    const stories = await topNews(db, projectId, now)
    expect(stories[0]).toMatchObject({
      title: 'Agent runtime ships sandboxes',
      url: 'https://news.example/runtime',
      confidence: 'confirmed',
      sourceCount: 2,
    })
    expect(stories.map((s) => s.title)).not.toContain('Old agent story')
  })

  it('leaves out a story already reported, by any of the addresses that carry it', async () => {
    const all = await topNews(db, projectId, now)
    const top = all[0]!
    const rest = await topNews(db, projectId, now, 10, new Set(['https://news.example/runtime']))
    expect(rest.map((s) => s.title)).not.toContain(top.title)
    expect(rest.length).toBe(all.length - 1)
  })

  it('reports a source after its fifth failure in a row, and forgets the count once it reads', async () => {
    feedUp = false
    let result = ''
    for (let i = 0; i < 5; i++) result = await runNews(projectId, ctx(), { fetch, reddit, now })
    expect(result).toBe(`Read 3 sources: 0 new stories. ${FEED} failed 5 times in a row: HTTP 404.`)
    feedUp = true
    await runNews(projectId, ctx(), { fetch, reddit, now })
    const [source] = await db
      .select()
      .from(schema.newsSources)
      .where(eq(schema.newsSources.target, FEED))
    expect(source).toMatchObject({ failures: 0, lastError: null })
  })

  it('reads without Reddit when Reddit is not configured, and says so', async () => {
    expect(await runNews(projectId, ctx(), { fetch, reddit: null, now })).toBe(
      'Read 2 sources: 0 new stories. Reddit is not configured, so it was not read.',
    )
  })

  it('refuses a feed address that does not answer with a feed, and keeps nothing', async () => {
    const page = async () => new Response('<html><body>Hi</body></html>')
    await expect(addCheckedFeed(db, projectId, 'https://site.example/', page)).rejects.toThrow(
      NotAFeedError,
    )
    const sources = await db
      .select()
      .from(schema.newsSources)
      .where(eq(schema.newsSources.target, 'https://site.example/'))
    expect(sources).toHaveLength(0)
  })

  it('shows the panel the ranked stories and each source with its state', async () => {
    const view = await newsView(db, projectId, now)
    expect(view.strategyReady).toBe(true)
    expect(view.stories[0]!.title).toBe('Agent runtime ships sandboxes')
    expect(view.sources.map((s) => [s.kind, s.target, s.failures]).sort()).toEqual(
      [
        ['hn', 'topics', 0],
        ['reddit', 'topics', 0],
        ['rss', FEED, 0],
      ].sort(),
    )
  })
})
