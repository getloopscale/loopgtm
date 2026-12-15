import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { screenedFetch } from 'loopzero-agents/tools'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { crawlSite } from './crawl'
import { postgresPageStore } from './pg-store'

/**
 * The module 1 acceptance check: the real site, read through LoopZero's screened fetch, into a real
 * Postgres. It needs `DATABASE_URL` and network, so it is skipped without them; CI provides both.
 */
const url = process.env.DATABASE_URL
const SITE = 'https://www.getloopscale.com/'

describe.skipIf(!url)('crawling getloopscale.com into Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: `integration ${Date.now()}`, siteUrl: `${SITE}?run=${Date.now()}` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('stores every sitemap page, then finds nothing changed on an immediate second crawl', async () => {
    const fetch = (u: string) => screenedFetch(u)
    const store = postgresPageStore(db)

    const first = await crawlSite({ projectId, siteUrl: SITE, fetch, store })
    expect(first.found).toBeGreaterThan(0)
    expect(first.failed).toBe(0)
    expect(first.new).toBe(first.found)

    const rows = await db.select().from(schema.pages).where(eq(schema.pages.projectId, projectId))
    expect(rows).toHaveLength(first.found)
    const home = rows.find((r) => r.url === SITE)
    expect(home).toMatchObject({ status: 200, error: null })
    expect(home?.title).toMatch(/LoopScale/i)
    expect(home?.headings.length).toBeGreaterThan(0)
    expect(home?.text.length).toBeGreaterThan(100)

    const second = await crawlSite({ projectId, siteUrl: SITE, fetch, store })
    expect(second).toMatchObject({ found: first.found, new: 0, changed: 0, failed: 0 })
  }, 120_000)

  it('removes only the missing pages of the project it was asked about', async () => {
    const store = postgresPageStore(db)
    const [other] = await db
      .insert(schema.projects)
      .values({ name: `other ${Date.now()}`, siteUrl: `${SITE}?other=${Date.now()}` })
      .returning()
    const otherId = other!.id
    try {
      await db.delete(schema.pages).where(eq(schema.pages.projectId, projectId))
      await db.insert(schema.pages).values([
        { projectId, url: SITE, contentHash: 'a' },
        { projectId, url: `${SITE}pricing/`, contentHash: 'b' },
        { projectId: otherId, url: `${SITE}pricing/`, contentHash: 'b' },
      ])

      expect(await store.removeMissing(projectId, [SITE])).toBe(1)

      expect([...(await store.existingHashes(projectId)).keys()]).toEqual([SITE])
      expect([...(await store.existingHashes(otherId)).keys()]).toEqual([`${SITE}pricing/`])
    } finally {
      await db.delete(schema.projects).where(eq(schema.projects.id, otherId))
    }
  })
})
