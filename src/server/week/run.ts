import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm'

import { AGENTS } from '../automations/agents'
import type { AgentTask, TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { documents, drafts, projects, weekRuns } from '../db/schema'
import { geoHistory } from '../geo/store'
import { readLatestAudit } from '../overview/read'
import { weekGeoTask } from './geo'
import { weekMeetingTask } from './meeting'
import { geoSummary } from '../overview/summary'
import {
  WEEK_STEP_BOT,
  WEEK_STEP_KEYS,
  WEEK_STEP_LABELS,
  weekRunStateSchema,
  type WeekRun,
  type WeekStep,
  type WeekStepKey,
  type WeekSummary,
} from '../../shared/week'

/**
 * A run that has not moved for this long is taken as stopped (the server restarted under it), so it
 * no longer holds the project. The slowest step, the six strategy documents, takes about twelve minutes.
 */
const STALE_AFTER_MS = 3 * 60 * 60_000

/** A press of "Run the week" while the project already has a run queued or running. */
export class WeekRunActiveError extends Error {
  constructor(readonly projectId: string) {
    super(`Project ${projectId} already has a week run queued or running; wait for it to end`)
    this.name = 'WeekRunActiveError'
  }
}

/** A press of "Run the week" for a project that does not exist. */
export class WeekProjectNotFoundError extends Error {
  constructor(readonly projectId: string) {
    super(`Project ${projectId} does not exist`)
    this.name = 'WeekProjectNotFoundError'
  }
}

/** The card states that still wait for the owner, as the approval queue counts them. */
const WAITING_CARD_STATES = ['draft', 'needs_check']

function firstSteps(): WeekStep[] {
  return WEEK_STEP_KEYS.map((key) => ({
    key,
    bot: WEEK_STEP_BOT[key],
    label: AGENTS[key]?.label ?? WEEK_STEP_LABELS[key] ?? key,
    state: 'waiting',
    result: null,
    error: null,
    startedAt: null,
    finishedAt: null,
  }))
}

type Row = typeof weekRuns.$inferSelect

function view(row: Row): WeekRun {
  return {
    id: row.id,
    projectId: row.projectId,
    state: weekRunStateSchema.parse(row.state),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    steps: row.steps,
    summary: row.summary ?? null,
  }
}

/**
 * Creates a queued run for the project and hands it to `enqueue`. A run that stopped moving hours ago
 * is closed first; a live one makes this throw `WeekRunActiveError`. When `enqueue` fails, the run is
 * closed as failed so it never holds the project, and the error goes up.
 */
export async function startWeek(
  db: Database,
  projectId: string,
  enqueue: (runId: string) => Promise<unknown>,
  now = new Date(),
): Promise<WeekRun> {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) throw new WeekProjectNotFoundError(projectId)
  await db
    .update(weekRuns)
    .set({
      state: 'failed',
      error: 'The run stopped moving, probably because the server restarted under it',
      finishedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(weekRuns.projectId, projectId),
        inArray(weekRuns.state, ['queued', 'running']),
        lt(weekRuns.updatedAt, new Date(now.getTime() - STALE_AFTER_MS)),
      ),
    )
  const [row] = await db
    .insert(weekRuns)
    .values({ projectId, steps: firstSteps(), createdAt: now, updatedAt: now })
    .onConflictDoNothing()
    .returning()
  if (!row) throw new WeekRunActiveError(projectId)
  try {
    await enqueue(row.id)
  } catch (error) {
    await db
      .update(weekRuns)
      .set({
        state: 'failed',
        error: `The run could not be queued: ${error instanceof Error ? error.message : String(error)}`,
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(weekRuns.id, row.id))
    throw error
  }
  return view(row)
}

/** The project's latest run, or null before the first press. */
export async function latestWeek(db: Database, projectId: string): Promise<WeekRun | null> {
  const [row] = await db
    .select()
    .from(weekRuns)
    .where(eq(weekRuns.projectId, projectId))
    .orderBy(desc(weekRuns.createdAt))
    .limit(1)
  return row ? view(row) : null
}

/** What the week produced, read from the stores the agents wrote to; nothing is estimated. */
export async function weekSummary(
  db: Database,
  projectId: string,
  since: Date,
): Promise<WeekSummary> {
  const [[cards], [ready], audit, geo] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(drafts)
      .where(
        and(
          eq(drafts.projectId, projectId),
          gte(drafts.createdAt, since),
          inArray(drafts.status, WAITING_CARD_STATES),
        ),
      ),
    db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(documents)
      .where(and(eq(documents.projectId, projectId), eq(documents.state, 'ready'))),
    readLatestAudit(db, projectId),
    geoHistory(db, projectId),
  ])
  const engines = geoSummary(geo)
  const asked = engines.reduce((sum, e) => sum + e.asked, 0)
  return {
    cardsWaiting: cards?.count ?? 0,
    documentsReady: ready?.count ?? 0,
    seoFindings: audit?.state === 'done' ? audit.findings : null,
    geo: asked === 0 ? null : { cited: engines.reduce((sum, e) => sum + e.cited, 0), asked },
  }
}

/**
 * The work behind each step: the automation agent of the same name, except GEO, which first adds the
 * buyer questions a new project lacks (`./geo`), and the meeting, which queues a weekly-diagnosis
 * meeting and does not wait for it (`./meeting`).
 */
export const WEEK_TASKS: Partial<Record<WeekStepKey, AgentTask>> = {
  ...Object.fromEntries(WEEK_STEP_KEYS.map((key) => [key, AGENTS[key]?.run])),
  geo: weekGeoTask,
  meeting: weekMeetingTask,
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Runs one queued run: each step in order, every change stored as it happens so the panel can follow.
 * A step that fails is recorded with its error and the next one runs, since most steps do not need
 * the one before (the strategy writes from the pages already stored when the crawl fails). The run
 * is done when at least one step worked. A stop of the job marks the steps left as not run.
 */
export async function runWeek(
  db: Database,
  runId: string,
  ctx: Omit<TaskContext, 'db'>,
  tasks: Partial<Record<WeekStepKey, AgentTask>> = WEEK_TASKS,
): Promise<void> {
  const startedAt = new Date()
  const [claimed] = await db
    .update(weekRuns)
    .set({ state: 'running', startedAt, updatedAt: startedAt })
    .where(and(eq(weekRuns.id, runId), eq(weekRuns.state, 'queued')))
    .returning()
  if (!claimed) return
  const steps = claimed.steps.map((s) => ({ ...s }))
  const save = async (changes: Partial<Row> = {}) => {
    await db
      .update(weekRuns)
      .set({ steps, updatedAt: new Date(), ...changes })
      .where(eq(weekRuns.id, runId))
  }

  try {
    for (const step of steps) {
      if (ctx.signal.aborted) {
        step.state = 'failed'
        step.error = 'Not run: the run was stopped before this step'
        continue
      }
      await ctx.extendLease()
      step.state = 'running'
      step.startedAt = new Date().toISOString()
      await save()
      const task = tasks[step.key]
      try {
        if (!task) throw new Error(`There is no agent called "${step.key}"`)
        step.result = await task(claimed.projectId, { ...ctx, db })
        step.state = 'done'
      } catch (error) {
        step.error = message(error)
        step.state = 'failed'
      }
      step.finishedAt = new Date().toISOString()
      await save()
    }
    const summary = await weekSummary(db, claimed.projectId, startedAt)
    const worked = steps.some((s) => s.state === 'done')
    await save({
      state: worked ? 'done' : 'failed',
      summary,
      error: worked ? null : 'Every step failed; each step says why',
      finishedAt: new Date(),
    })
  } catch (error) {
    // A store that failed under the run: close it so it does not hold the project, then fail loud.
    await save({ state: 'failed', error: message(error), finishedAt: new Date() })
    throw error
  }
}
