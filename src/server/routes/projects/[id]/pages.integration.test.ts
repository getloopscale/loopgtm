import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../../../db'
import * as schema from '../../../db/schema'
import { PARAMS, projectPages } from './pages'

describe('the id of GET /api/projects/:id/pages', () => {
  it('takes a UUID and refuses anything else', () => {
    expect(PARAMS.safeParse({ id: '0b6f2f0e-3c3a-4c43-9d5b-6a1f1d7f3a10' }).success).toBe(true)
    for (const id of ['1', 'abc', '', "1' or '1'='1"]) {
      expect(PARAMS.safeParse({ id }).success, id).toBe(false)
    }
  })
})

/** Real Postgres. Skipped without `DATABASE_URL`, as the crawl's own integration test is. */
const url = process.env.DATABASE_URL

describe.skipIf(!url)("a project's crawled pages", () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let emptyId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const stamp = Date.now()
    const [project, empty] = await db
      .insert(schema.projects)
      .values([
        { name: 'pages route', siteUrl: `https://pages-route.test/?run=${stamp}` },
        { name: 'pages route, empty', siteUrl: `https://pages-route-empty.test/?run=${stamp}` },
      ])
      .returning()
    projectId = project!.id
    emptyId = empty!.id
    await db.insert(schema.pages).values([
      {
        projectId,
        url: 'https://pages-route.test/b',
        status: 404,
        title: null,
        headings: [],
        contentHash: 'b',
      },
      {
        projectId,
        url: 'https://pages-route.test/a',
        status: 200,
        title: 'A',
        description: 'About A',
        headings: [
          { level: 1, text: 'A' },
          { level: 2, text: 'More' },
        ],
        text: 'body text that the list does not need',
        contentHash: 'a',
      },
    ])
    await db.insert(schema.crawlRuns).values([
      { projectId, startedAt: new Date('2026-12-01T10:00:00Z'), state: 'done', pagesFound: 1 },
      {
        projectId,
        startedAt: new Date('2026-12-02T10:00:00Z'),
        finishedAt: new Date('2026-12-02T10:01:00Z'),
        state: 'failed',
        error: 'sitemap unreachable',
        pagesFound: 2,
        pagesNew: 1,
        pagesChanged: 0,
        pagesUnchanged: 0,
        pagesFailed: 1,
      },
    ])
  })

  afterAll(async () => {
    if (db) {
      for (const id of [projectId, emptyId].filter(Boolean)) {
        await db.delete(schema.projects).where(eq(schema.projects.id, id))
      }
    }
    await pool?.end()
  })

  it('lists the pages by address, with their heading count and without their text', async () => {
    const view = await projectPages(db, projectId)
    expect(view?.pages.map((p) => [p.url, p.status, p.title, p.headingCount])).toEqual([
      ['https://pages-route.test/a', 200, 'A', 2],
      ['https://pages-route.test/b', 404, null, 0],
    ])
    expect(view?.pages[0]).not.toHaveProperty('text')
    expect(view?.pages[0]?.description).toBe('About A')
    expect(Number.isNaN(Date.parse(view!.pages[0]!.lastCrawledAt))).toBe(false)
  })

  it('answers the last crawl run, the one that started last', async () => {
    const view = await projectPages(db, projectId)
    expect(view?.lastRun).toMatchObject({
      state: 'failed',
      startedAt: '2026-12-02T10:00:00.000Z',
      finishedAt: '2026-12-02T10:01:00.000Z',
      error: 'sitemap unreachable',
      pagesFound: 2,
      pagesNew: 1,
      pagesFailed: 1,
    })
  })

  it('answers no pages and no run for a project never crawled', async () => {
    expect(await projectPages(db, emptyId)).toEqual({ pages: [], lastRun: null })
  })

  it('answers nothing for a project that does not exist', async () => {
    expect(await projectPages(db, '0b6f2f0e-3c3a-4c43-9d5b-6a1f1d7f3a10')).toBeUndefined()
  })
})
