import { and, count, eq } from 'drizzle-orm'

import type { AgentTask } from '../automations/tasks'
import type { Database } from '../db'
import { geoPrompts } from '../db/schema'
import { addPrompts, runGeo, suggestPrompts } from '../geo/store'

/** Questions a week adds to a project that tracks none: enough to read a citation rate, few model calls. */
export const WEEK_GEO_QUESTIONS = 5

type StepContext<Db> = {
  db: Db
  signal: AbortSignal
  extendLease: (seconds?: number) => Promise<void>
}

export type WeekGeoDeps<Db> = {
  countQuestions: (db: Db, projectId: string) => Promise<number>
  suggest: (db: Db, projectId: string, signal: AbortSignal) => Promise<string[]>
  add: (db: Db, projectId: string, prompts: string[]) => Promise<unknown>
  run: (projectId: string, ctx: StepContext<Db>) => Promise<string>
}

/**
 * The GEO step of a week. A project that tracks no buyer question would ask the assistants nothing,
 * so the step first adds the questions the strategy suggests, as the owner's "ask for suggestions"
 * button does, then asks them. Questions the owner already tracks are kept as they are.
 */
export async function weekGeo<Db>(
  projectId: string,
  ctx: StepContext<Db>,
  deps: WeekGeoDeps<Db>,
): Promise<string> {
  if ((await deps.countQuestions(ctx.db, projectId)) > 0) return deps.run(projectId, ctx)
  const questions = (await deps.suggest(ctx.db, projectId, ctx.signal)).slice(0, WEEK_GEO_QUESTIONS)
  if (questions.length === 0) {
    throw new Error(
      `No buyer question was suggested for project ${projectId}; add one on the GEO page`,
    )
  }
  await deps.add(ctx.db, projectId, questions)
  const asked = await deps.run(projectId, ctx)
  return `Added ${questions.length} buyer questions. ${asked}`
}

async function countQuestions(db: Database, projectId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(geoPrompts)
    .where(and(eq(geoPrompts.projectId, projectId), eq(geoPrompts.enabled, true)))
  return row?.n ?? 0
}

/** The GEO step as the week runs it, on the project's own stores and the configured assistants. */
export const weekGeoTask: AgentTask = (projectId, ctx) =>
  weekGeo(projectId, ctx, {
    countQuestions,
    suggest: suggestPrompts,
    add: addPrompts,
    run: (id, c) => runGeo(id, c),
  })
