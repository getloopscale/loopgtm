import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { teamDay } from './team-day'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-14T21:00:00Z')
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000)

describe.skipIf(!url)("the team's last day, as the report reads it", () => {
  let pool: pg.Pool
  let db: Database
  let project: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [p] = await db
      .insert(schema.projects)
      .values({ name: 'Team day', siteUrl: `https://team-day-${Date.now()}.example/` })
      .returning()
    project = p!.id
    const [talon] = await db
      .insert(schema.bots)
      .values({
        projectId: project,
        handle: 'talon',
        name: 'Talon',
        stage: 'content',
        role: 'X',
        voice: 'Plain.',
        instructions: 'Own X.',
        tools: [],
        tasks: [],
      })
      .returning()
    const [daily] = await db
      .insert(schema.botRoutines)
      .values({
        botId: talon!.id,
        instruction: "Write today's blog article from this week's plan with write_article.",
        schedule: '0 9 * * 1-5',
        timezone: 'America/Sao_Paulo',
      })
      .returning()
    await db.insert(schema.botRoutineRuns).values([
      {
        routineId: daily!.id,
        scheduledFor: hoursAgo(9),
        state: 'done',
        result: '**Title:** What goes into your first bill',
        finishedAt: hoursAgo(9),
      },
      {
        routineId: daily!.id,
        scheduledFor: hoursAgo(40),
        state: 'failed',
        error: 'An old failure',
        finishedAt: hoursAgo(40),
      },
    ])
    const card = (over: Partial<typeof schema.drafts.$inferInsert>) => ({
      projectId: project,
      agent: 'talon',
      channel: 'x',
      body: 'A post',
      createdAt: hoursAgo(5),
      ...over,
    })
    await db.insert(schema.drafts).values([
      card({
        body: 'We cut deploys.\nMore here.',
        status: 'published',
        publishedAt: hoursAgo(3),
        externalUrl: 'https://x.com/i/status/1',
      }),
      card({ body: 'Waiting for the tap', status: 'draft' }),
      card({ body: 'It broke', status: 'failed', error: 'X refused: duplicate' }),
      card({ body: 'Old news', status: 'published', publishedAt: hoursAgo(50) }),
    ])
    await db.insert(schema.articles).values({
      projectId: project,
      topic: 'What goes into your first bill',
      state: 'ready',
      slug: 'first-bill',
      createdAt: hoursAgo(8),
    })
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it('lists what went out, what waits, what broke, the articles and each routine run of the last 24 hours', async () => {
    const day = await teamDay(db, project, now)

    expect(day.since).toBe(hoursAgo(24).toISOString())
    expect(day.published).toEqual([
      { channel: 'x', bot: 'talon', text: 'We cut deploys.', url: 'https://x.com/i/status/1' },
    ])
    expect(day.waiting).toEqual([{ channel: 'x', bot: 'talon', text: 'Waiting for the tap' }])
    expect(day.problems).toEqual([
      {
        channel: 'x',
        bot: 'talon',
        status: 'failed',
        text: 'It broke',
        error: 'X refused: duplicate',
      },
    ])
    expect(day.articles).toEqual([
      { topic: 'What goes into your first bill', state: 'ready', slug: 'first-bill', error: null },
    ])
    expect(day.routines).toEqual([
      {
        bot: 'talon',
        instruction: "Write today's blog article from this week's plan with write_article.",
        state: 'done',
        answer: '**Title:** What goes into your first bill',
        error: null,
      },
    ])
  })
})
