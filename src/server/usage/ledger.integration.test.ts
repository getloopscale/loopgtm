import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { monthlyUsage, recordUsage } from './ledger'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the usage ledger in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Ledger', siteUrl: `https://ledger-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('adds up each agent of a project in a month, counting unpriced calls apart', async () => {
    const at = (iso: string) => new Date(iso)
    const base = { projectId, kind: 'model' as const, provider: 'openai-chatgpt', model: 'gpt' }
    await recordUsage(db, {
      ...base,
      agent: 'writer',
      inputTokens: 100,
      outputTokens: 50,
      costUsd: null,
      at: at('2026-12-02T10:00:00Z'),
    })
    await recordUsage(db, {
      ...base,
      agent: 'writer',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: null,
      at: at('2026-12-03T10:00:00Z'),
    })
    await recordUsage(db, {
      ...base,
      agent: 'geo',
      kind: 'api',
      provider: 'gemini',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0.035,
      at: at('2026-12-03T11:00:00Z'),
    })
    await recordUsage(db, {
      ...base,
      agent: 'geo',
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 1,
      at: at('2026-11-30T23:59:00Z'),
    })

    const december = await monthlyUsage(db, { projectId, month: '2026-12' })
    expect(december).toEqual([
      { agent: 'geo', calls: 1, inputTokens: 0, outputTokens: 0, costUsd: 0.035, unpriced: 0 },
      { agent: 'writer', calls: 2, inputTokens: 110, outputTokens: 55, costUsd: 0, unpriced: 2 },
    ])
  })
})
