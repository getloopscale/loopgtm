import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { addKeywords, rankHistory, removeKeyword, trackRanks } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('rank tracking in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Ranks', siteUrl: `https://ranks-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('keeps each keyword once, trimmed and lowercased', async () => {
    await addKeywords(db, projectId, ['Deploy AI agent ', 'deploy ai agent', 'agent hosting'])
    const history = await rankHistory(db, projectId)
    expect(history.map((k) => k.keyword).sort()).toEqual(['agent hosting', 'deploy ai agent'])
  })

  it('records one row per keyword and day, and a later run updates the same day', async () => {
    let position = 9
    const positions = async (keyword: string) =>
      keyword === 'deploy ai agent'
        ? [
            { day: '2026-12-01', clicks: 0, impressions: 4, position: 11 },
            { day: '2026-12-02', clicks: 1, impressions: 6, position },
          ]
        : []
    const first = await trackRanks(db, projectId, { positions })
    expect(first).toBe('Tracked 2 keywords: 1 with Google impressions, 2 days recorded.')
    position = 7
    await trackRanks(db, projectId, { positions })
    const k = (await rankHistory(db, projectId)).find((r) => r.keyword === 'deploy ai agent')!
    expect(k.days).toEqual([
      { day: '2026-12-01', clicks: 0, impressions: 4, position: 11 },
      { day: '2026-12-02', clicks: 1, impressions: 6, position: 7 },
    ])
    const none = (await rankHistory(db, projectId)).find((r) => r.keyword === 'agent hosting')!
    expect(none.days).toEqual([])
  })

  it('keeps no day without impressions, whose position Google leaves at 0', async () => {
    await trackRanks(db, projectId, {
      positions: async (keyword) =>
        keyword === 'agent hosting'
          ? [{ day: '2026-12-01', clicks: 0, impressions: 0, position: 0 }]
          : [],
    })
    const none = (await rankHistory(db, projectId)).find((r) => r.keyword === 'agent hosting')!
    expect(none.days).toEqual([])
  })

  it('removes a keyword with its history', async () => {
    const k = (await rankHistory(db, projectId)).find((r) => r.keyword === 'agent hosting')!
    await removeKeyword(db, projectId, k.id)
    expect((await rankHistory(db, projectId)).map((r) => r.keyword)).toEqual(['deploy ai agent'])
  })
})
