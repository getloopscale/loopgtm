import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { loadWeeks, marketingMixView, refitModel, saveWeeks, type RecordedWeek } from './history'

const url = process.env.DATABASE_URL

const week = (i: number) => new Date(Date.UTC(2025, 0, 6 + 7 * i)).toISOString().slice(0, 10)

/** Sixty weeks: the blog runs in bursts of six weeks and each burst brings sign ups. */
function history(weeks: number): RecordedWeek[] {
  return Array.from({ length: weeks }, (_, t) => {
    const blog = Math.floor(t / 6) % 2 === 0 ? 1 + (t % 3) : 0
    const published: Record<string, number> = blog ? { blog } : {}
    return {
      week: week(t),
      signups: 2 + blog * 2 + (t % 2),
      published,
      visits: 100 + t,
      searchClicks: null,
    }
  })
}

describe.skipIf(!url)('the marketing history and its model', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  const project = async () => {
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'mmm test', siteUrl: `https://mmm-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(row!.id)
    return row!.id
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    for (const id of created) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool.end()
  })

  it('keeps the weeks, and a second recording replaces the same weeks', async () => {
    const id = await project()
    await saveWeeks(db, id, history(3))
    await saveWeeks(db, id, [{ ...history(1)[0]!, signups: 9 }])
    const kept = await loadWeeks(db, id)
    expect(kept).toHaveLength(3)
    expect(kept[0]).toEqual({ ...history(1)[0], signups: 9 })
  })

  it('fits and keeps a model once the history carries one, and shows it', async () => {
    const id = await project()
    await saveWeeks(db, id, history(60))
    expect(await refitModel(db, id)).toBe(true)
    const view = await marketingMixView(db, id)
    expect(view.readiness.ready).toBe(true)
    expect(view.readiness.weeks).toBe(60)
    expect(view.result?.channels.map((c) => c.channel)).toEqual(['blog'])
    expect(view.result?.weeks).toHaveLength(60)
  }, 60_000)

  it('keeps no model while the history is short, and says what is missing', async () => {
    const id = await project()
    await saveWeeks(db, id, history(3))
    expect(await refitModel(db, id)).toBe(false)
    const view = await marketingMixView(db, id)
    expect(view.result).toBeNull()
    expect(view.readiness).toMatchObject({ weeks: 3, required: 26, ready: false })
    const kept = await db
      .select()
      .from(schema.marketingModels)
      .where(eq(schema.marketingModels.projectId, id))
    expect(kept).toEqual([])
  })
})
