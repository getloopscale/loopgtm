import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { readActivity, readCardCounts, readLatestAudit, readOpenFindings } from './read'

const url = process.env.DATABASE_URL
const at = (iso: string) => new Date(iso)

describe.skipIf(!url)('what the overview reads from Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let otherId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const stamp = Date.now()
    const [project, other] = await db
      .insert(schema.projects)
      .values([
        { name: 'Overview', siteUrl: `https://overview-${stamp}.example/` },
        { name: 'Other', siteUrl: `https://overview-other-${stamp}.example/` },
      ])
      .returning()
    projectId = project!.id
    otherId = other!.id

    const card = (projectId: string, status: string, createdAt: string, scheduledFor?: string) => ({
      projectId,
      agent: 'writer',
      channel: 'linkedin',
      title: `${status} card`,
      body: 'b',
      status,
      createdAt: at(createdAt),
      scheduledFor: scheduledFor ? at(scheduledFor) : null,
    })
    await db
      .insert(schema.drafts)
      .values([
        card(projectId, 'draft', '2026-12-06T10:00:00Z', '2026-12-08T13:00:00Z'),
        card(projectId, 'needs_check', '2026-12-05T10:00:00Z'),
        card(projectId, 'failed', '2026-11-20T10:00:00Z'),
        card(projectId, 'approved', '2026-11-20T10:00:00Z', '2026-12-09T09:00:00Z'),
        card(projectId, 'published', '2026-11-20T10:00:00Z', '2026-12-08T08:00:00Z'),
        card(otherId, 'draft', '2026-12-06T11:00:00Z', '2026-12-08T10:00:00Z'),
      ])

    const [rule] = await db
      .insert(schema.automationRules)
      .values({ projectId, agent: 'x', channel: 'x', schedule: '0 9 * * *' })
      .returning()
    await db.insert(schema.automationRuns).values([
      {
        ruleId: rule!.id,
        scheduledFor: at('2026-12-06T09:00:00Z'),
        state: 'failed',
        error: 'quota',
        finishedAt: at('2026-12-06T09:01:00Z'),
      },
      { ruleId: rule!.id, scheduledFor: at('2026-11-01T09:00:00Z'), state: 'done' },
    ])
    const [bot] = await db
      .insert(schema.bots)
      .values({
        projectId,
        handle: 'scout',
        name: 'Scout',
        stage: 'trends',
        role: 'r',
        voice: 'v',
        instructions: 'i',
        tools: [],
        tasks: [],
      })
      .returning()
    const [routine] = await db
      .insert(schema.botRoutines)
      .values({ botId: bot!.id, instruction: 'Read the news', schedule: '0 8 * * *' })
      .returning()
    await db.insert(schema.botRoutineRuns).values({
      routineId: routine!.id,
      scheduledFor: at('2026-12-07T08:00:00Z'),
      state: 'running',
      startedAt: at('2026-12-07T08:00:05Z'),
    })
    await db.insert(schema.crawlRuns).values({
      projectId,
      startedAt: at('2026-12-04T07:00:00Z'),
      finishedAt: at('2026-12-04T07:05:00Z'),
      state: 'done',
      pagesFound: 40,
      pagesNew: 2,
      pagesChanged: 3,
    })
    const [audit] = await db
      .insert(schema.auditRuns)
      .values({
        projectId,
        state: 'done',
        startedAt: at('2026-12-03T07:00:00Z'),
        finishedAt: at('2026-12-03T07:10:00Z'),
      })
      .returning()
    const finding = (pageUrl: string, kind: string, pullRequestUrl: string | null = null) => ({
      runId: audit!.id,
      pageUrl,
      kind,
      detail: 'd',
      fix: 'f',
      pullRequestUrl,
    })
    await db
      .insert(schema.auditFindings)
      .values([
        finding('a', 'title'),
        finding('b', 'title'),
        finding('c', 'broken_link'),
        finding('d', 'title', 'https://github.com/acme/site/pull/1'),
      ])
  })

  afterAll(async () => {
    for (const id of [projectId, otherId].filter(Boolean)) {
      await db.delete(schema.projects).where(eq(schema.projects.id, id))
    }
    await pool?.end()
  })

  it("lists the project's runs and new cards since the date, newest first, and nothing of other projects", async () => {
    const activity = await readActivity(db, projectId, at('2026-11-30T00:00:00Z'))
    expect(activity.map((a) => [a.source, a.who, a.state, a.subject, a.channel, a.error])).toEqual([
      ['routine', 'Scout', 'running', 'Read the news', null, null],
      ['draft', 'writer', 'done', 'draft card', 'linkedin', null],
      ['automation', 'x', 'failed', null, 'x', 'quota'],
      ['draft', 'writer', 'done', 'needs_check card', 'linkedin', null],
      ['crawl', 'crawl', 'done', '5', null, null],
      ['audit', 'audit', 'done', '4', null, null],
    ])
  })

  it('counts the cards that wait for a decision apart from the failed ones', async () => {
    expect(await readCardCounts(db, projectId)).toEqual({ waiting: 2, failed: 1 })
  })

  it('counts the open findings of the latest finished audit by kind, most first', async () => {
    expect(await readOpenFindings(db, projectId)).toEqual({
      finishedAt: '2026-12-03T07:10:00.000Z',
      findings: [
        { kind: 'title', count: 2 },
        { kind: 'broken_link', count: 1 },
      ],
    })
  })

  it('has no findings to count for a project that never finished an audit', async () => {
    expect(await readOpenFindings(db, otherId)).toBeNull()
  })

  it('reads the latest audit with how many problems it found', async () => {
    expect(await readLatestAudit(db, projectId)).toEqual({
      state: 'done',
      findings: 4,
      finishedAt: '2026-12-03T07:10:00.000Z',
    })
  })
})
