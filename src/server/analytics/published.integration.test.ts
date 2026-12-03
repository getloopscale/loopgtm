import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { publishedByWeek } from './published'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('what each agent published, per week', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'analytics test', siteUrl: `https://analytics-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    const row = (agent: string, channel: string, status: string, publishedAt: Date | null) => ({
      projectId,
      agent,
      channel,
      body: 'x',
      status,
      publishedAt,
    })
    await db.insert(schema.drafts).values([
      row('writer', 'blog', 'published', new Date('2026-12-03T10:00:00Z')), // Thursday
      row('writer', 'blog', 'published', new Date('2026-11-30T00:30:00Z')), // Monday, same week
      row('x', 'x', 'published', new Date('2026-11-26T12:00:00Z')), // the week before
      row('x', 'x', 'skipped', null),
      row('x', 'x', 'published', new Date('2026-10-01T12:00:00Z')), // before the range
    ])
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('counts published items by Monday week, agent and channel, from the given day on', async () => {
    expect(await publishedByWeek(db, projectId, '2026-11-23')).toEqual([
      { week: '2026-11-23', agent: 'x', channel: 'x', published: 1 },
      { week: '2026-11-30', agent: 'writer', channel: 'blog', published: 2 },
    ])
  })
})
