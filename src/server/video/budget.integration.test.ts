import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { releaseMonthSpend, reserveMonthSpend } from './month-spend'

const url = process.env.DATABASE_URL
// A month no other test writes fal spend in, so the sum starts at zero.
const now = new Date('2031-03-15T12:00:00Z')

describe.skipIf(!url)('a provider month cap in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 6 })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Budget', siteUrl: `https://budget-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('lets only as many clips through as the cap holds when they ask at the same time', async () => {
    const ask = () =>
      reserveMonthSpend(db, {
        provider: 'fal',
        projectId,
        model: 'm',
        costUsd: 0.47,
        capUsd: 1,
        now,
      })
    const results = await Promise.all([ask(), ask(), ask(), ask()])
    expect(results.filter(Boolean)).toHaveLength(2)
  })

  it('counts each provider against its own cap', async () => {
    const month = new Date('2031-05-15T12:00:00Z')
    const book = (provider: string) =>
      reserveMonthSpend(db, {
        provider,
        projectId,
        model: 'm',
        costUsd: 0.9,
        capUsd: 1,
        now: month,
      })
    expect(await book('fal')).not.toBeNull()
    expect(await book('elevenlabs')).not.toBeNull()
    expect(await book('elevenlabs')).toBeNull()
  })

  it('frees the room of a released reservation', async () => {
    const later = new Date('2031-04-15T12:00:00Z')
    const first = await reserveMonthSpend(db, {
      provider: 'fal',
      projectId,
      model: 'm',
      costUsd: 0.9,
      capUsd: 1,
      now: later,
    })
    expect(
      await reserveMonthSpend(db, {
        provider: 'fal',
        projectId,
        model: 'm',
        costUsd: 0.9,
        capUsd: 1,
        now: later,
      }),
    ).toBeNull()
    await releaseMonthSpend(db, first!)
    expect(
      await reserveMonthSpend(db, {
        provider: 'fal',
        projectId,
        model: 'm',
        costUsd: 0.9,
        capUsd: 1,
        now: later,
      }),
    ).not.toBeNull()
  })
})
