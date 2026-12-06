import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { runXSearch, xSpentThisMonth } from './search'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('X search under a month cap', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  // A month no other test books in, so the sums are this test's alone.
  const now = new Date('2031-03-15T12:00:00Z')
  const config = { apiKey: 'k', model: 'grok-4.3', days: 7, monthlyCapUsd: 1 }
  const found = {
    answer: 'Found it',
    citations: ['https://x.com/a/status/1'],
    postsRead: 10,
    inputTokens: 100,
    outputTokens: 50,
    costUsd: 0.6,
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'X search', siteUrl: `https://xsearch-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('books what a search cost in the usage ledger', async () => {
    const result = await runXSearch(
      db,
      { projectId, question: 'q', config, now },
      async () => found,
    )
    expect(result.answer).toBe('Found it')
    expect(await xSpentThisMonth(db, now)).toBeCloseTo(0.6)
    const [row] = await db
      .select()
      .from(schema.usageEvents)
      .where(eq(schema.usageEvents.projectId, projectId))
    expect(row).toMatchObject({
      agent: 'x-search',
      kind: 'api',
      provider: 'xai',
      model: 'grok-4.3',
    })
  })

  it('refuses without calling xAI once the month reached its cap', async () => {
    await runXSearch(db, { projectId, question: 'q', config, now }, async () => found)
    let called = false
    await expect(
      runXSearch(db, { projectId, question: 'q', config, now }, async () => {
        called = true
        return found
      }),
    ).rejects.toThrow(/month cap of US\$1/)
    expect(called).toBe(false)
  })
})
