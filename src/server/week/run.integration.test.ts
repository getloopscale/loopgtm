import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { AgentTask } from '../automations/tasks'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { startWeekResponse } from '../routes/projects/[id]/week'
import { WEEK_STEP_KEYS, type WeekStepKey } from '../../shared/week'
import { latestWeek, runWeek, startWeek, WeekRunActiveError } from './run'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('Run the week in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []
  const ctx = { signal: new AbortController().signal, extendLease: async () => {} }
  const noQueue = async () => {}

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://week-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    return project!.id
  }

  /** Every step answers with its own key, except the ones given. */
  function fakeTasks(over: Partial<Record<WeekStepKey, AgentTask>> = {}) {
    const order: string[] = []
    const tasks = Object.fromEntries(
      WEEK_STEP_KEYS.map((key) => [
        key,
        over[key] ??
          (async () => {
            order.push(key)
            return `${key} worked`
          }),
      ]),
    )
    return { tasks, order }
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    if (created.length > 0) {
      await db.delete(schema.projects).where(inArray(schema.projects.id, created))
    }
    await pool?.end()
  })

  it('has no run before the first press', async () => {
    expect(await latestWeek(db, await newProject('week none'))).toBeNull()
  })

  it('queues a run with the nine steps in order, each with its bot, and hands it to the queue', async () => {
    const projectId = await newProject('week start')
    const queued: string[] = []
    const response = await startWeekResponse(db, projectId, async (runId) => {
      queued.push(runId)
    })
    expect(response.status).toBe(202)
    const run = await latestWeek(db, projectId)
    expect(queued).toEqual([run!.id])
    expect(run!.state).toBe('queued')
    expect(run!.steps.map((s) => [s.key, s.bot, s.state])).toEqual([
      ['crawler', 'atlas', 'waiting'],
      ['strategy', 'compass', 'waiting'],
      ['news', 'scout', 'waiting'],
      ['seo-audit', 'atlas', 'waiting'],
      ['geo', 'atlas', 'waiting'],
      ['x', 'quill', 'waiting'],
      ['linkedin', 'quill', 'waiting'],
      ['writer', 'quill', 'waiting'],
      ['meeting', 'gauge', 'waiting'],
    ])
    expect(run!.steps[1]!.label).toBe('Strategy documents')
    expect(run!.steps.at(-1)!.label).toBe('Weekly diagnosis meeting')
  })

  it('refuses a second press with 409 while a run is queued or running, and allows one after it ends', async () => {
    const projectId = await newProject('week twice')
    await startWeek(db, projectId, noQueue)
    await expect(startWeek(db, projectId, noQueue)).rejects.toBeInstanceOf(WeekRunActiveError)
    const again = await startWeekResponse(db, projectId, noQueue)
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({
      error: 'week_running',
      message: expect.stringContaining('already has a week run'),
    })
    const run = await latestWeek(db, projectId)
    await runWeek(db, run!.id, ctx, fakeTasks().tasks)
    expect((await startWeekResponse(db, projectId, noQueue)).status).toBe(202)
  })

  it('answers 404 for a project that does not exist', async () => {
    const response = await startWeekResponse(db, '0b6f2f0e-3c3a-4c43-9d5b-6a1f1d7f3a10', noQueue)
    expect(response.status).toBe(404)
  })

  it('closes the run when the queue refuses it, so it does not hold the project', async () => {
    const projectId = await newProject('week no queue')
    await expect(
      startWeek(db, projectId, async () => {
        throw new Error('queue down')
      }),
    ).rejects.toThrow('queue down')
    const run = await latestWeek(db, projectId)
    expect(run!.state).toBe('failed')
    expect(run!.error).toContain('queue down')
    expect((await startWeekResponse(db, projectId, noQueue)).status).toBe(202)
  })

  it('takes a run that stopped moving hours ago as stopped, and starts a new one', async () => {
    const projectId = await newProject('week stale')
    const old = await startWeek(db, projectId, noQueue, new Date(Date.now() - 4 * 3_600_000))
    const fresh = await startWeek(db, projectId, noQueue)
    expect(fresh.id).not.toBe(old.id)
    const [row] = await db.select().from(schema.weekRuns).where(eq(schema.weekRuns.id, old.id))
    expect(row!.state).toBe('failed')
    expect(row!.error).toMatch(/stopped moving/)
  })

  it('runs the steps in order and stores each change as it happens', async () => {
    const projectId = await newProject('week order')
    const run = await startWeek(db, projectId, noQueue)
    const seenDuringGeo: string[] = []
    const { tasks, order } = fakeTasks({
      geo: async () => {
        // What the panel reads in the middle of the run.
        const now = await latestWeek(db, projectId)
        seenDuringGeo.push(...now!.steps.map((s) => s.state))
        order.push('geo')
        return 'geo worked'
      },
    })
    await runWeek(db, run.id, ctx, tasks)
    expect(order).toEqual([...WEEK_STEP_KEYS])
    expect(seenDuringGeo).toEqual([
      'done',
      'done',
      'done',
      'done',
      'running',
      'waiting',
      'waiting',
      'waiting',
      'waiting',
    ])
    const done = await latestWeek(db, projectId)
    expect(done!.state).toBe('done')
    expect(done!.startedAt).not.toBeNull()
    expect(done!.finishedAt).not.toBeNull()
    expect(done!.steps.every((s) => s.state === 'done' && s.startedAt && s.finishedAt)).toBe(true)
    expect(done!.steps[0]!.result).toBe('crawler worked')
  })

  it('records a failing step with its error and goes on with the next one', async () => {
    const projectId = await newProject('week failing step')
    const run = await startWeek(db, projectId, noQueue)
    const { tasks, order } = fakeTasks({
      crawler: async () => {
        throw new Error('No sitemap could be read')
      },
    })
    await runWeek(db, run.id, ctx, tasks)
    const done = await latestWeek(db, projectId)
    expect(done!.state).toBe('done')
    expect(done!.steps[0]).toMatchObject({
      key: 'crawler',
      state: 'failed',
      error: 'No sitemap could be read',
      result: null,
    })
    expect(order).toContain('strategy')
    expect(order).toContain('writer')
  })

  it('ends failed when every step failed', async () => {
    const projectId = await newProject('week all fail')
    const run = await startWeek(db, projectId, noQueue)
    const fail = async (): Promise<string> => {
      throw new Error('model down')
    }
    const tasks = Object.fromEntries(WEEK_STEP_KEYS.map((key) => [key, fail]))
    await runWeek(db, run.id, ctx, tasks)
    const done = await latestWeek(db, projectId)
    expect(done!.state).toBe('failed')
    expect(done!.steps.every((s) => s.state === 'failed' && s.error === 'model down')).toBe(true)
  })

  it('marks the steps left as not run when the job is stopped', async () => {
    const projectId = await newProject('week stopped')
    const run = await startWeek(db, projectId, noQueue)
    const stop = new AbortController()
    const { tasks } = fakeTasks({
      strategy: async () => {
        stop.abort()
        return 'strategy worked'
      },
    })
    await runWeek(db, run.id, { ...ctx, signal: stop.signal }, tasks)
    const done = await latestWeek(db, projectId)
    expect(done!.steps.slice(0, 2).map((s) => s.state)).toEqual(['done', 'done'])
    expect(
      done!.steps.slice(2).every((s) => s.state === 'failed' && /stopped/.test(s.error!)),
    ).toBe(true)
  })

  it('sums up only what the stores hold: cards of this run still waiting, ready documents, the audit and GEO', async () => {
    const projectId = await newProject('week summary')
    // A card from before the run is not the run's.
    await db.insert(schema.drafts).values({
      projectId,
      agent: 'x',
      channel: 'x',
      body: 'older',
      createdAt: new Date(Date.now() - 86_400_000),
    })
    const run = await startWeek(db, projectId, noQueue)
    const { tasks } = fakeTasks({
      strategy: async (_projectId, { db }) => {
        await db.insert(schema.documents).values([
          { projectId, kind: 'product', state: 'ready' },
          { projectId, kind: 'brand-voice', state: 'failed' },
        ])
        return 'documents'
      },
      'seo-audit': async () => {
        const [audit] = await db
          .insert(schema.auditRuns)
          .values({ projectId, state: 'done', finishedAt: new Date() })
          .returning()
        await db.insert(schema.auditFindings).values(
          ['a', 'b'].map((p) => ({
            runId: audit!.id,
            pageUrl: `https://x.example/${p}`,
            kind: 'title',
            detail: 'missing',
            fix: 'add one',
          })),
        )
        return 'audit'
      },
      geo: async () => {
        const [prompt] = await db
          .insert(schema.geoPrompts)
          .values({ projectId, prompt: 'best invoicing app?' })
          .returning()
        await db.insert(schema.geoAnswers).values([
          { promptId: prompt!.id, engine: 'chatgpt', domainCited: true },
          { promptId: prompt!.id, engine: 'gemini', domainCited: false },
        ])
        return 'geo'
      },
      x: async () => {
        await db.insert(schema.drafts).values([
          { projectId, agent: 'x', channel: 'x', body: 'one' },
          { projectId, agent: 'x', channel: 'x', body: 'two', status: 'needs_check' },
          { projectId, agent: 'x', channel: 'x', body: 'decided', status: 'approved' },
        ])
        return 'posts'
      },
    })
    await runWeek(db, run.id, ctx, tasks)
    expect((await latestWeek(db, projectId))!.summary).toEqual({
      cardsWaiting: 2,
      documentsReady: 1,
      seoFindings: 2,
      geo: { cited: 1, asked: 2 },
    })
  })

  it('says nothing about an audit or GEO that never ran', async () => {
    const projectId = await newProject('week empty summary')
    const run = await startWeek(db, projectId, noQueue)
    await runWeek(db, run.id, ctx, fakeTasks().tasks)
    expect((await latestWeek(db, projectId))!.summary).toEqual({
      cardsWaiting: 0,
      documentsReady: 0,
      seoFindings: null,
      geo: null,
    })
  })

  it('runs a run once: a second job for the same run does nothing', async () => {
    const projectId = await newProject('week once')
    const run = await startWeek(db, projectId, noQueue)
    const first = fakeTasks()
    await runWeek(db, run.id, ctx, first.tasks)
    const second = fakeTasks()
    await runWeek(db, run.id, ctx, second.tasks)
    expect(second.order).toEqual([])
  })
})
