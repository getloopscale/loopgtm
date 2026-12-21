import { asc } from 'drizzle-orm'

import type { Database } from '../db'
import { projects } from '../db/schema'

/**
 * The project the marketing team lives in. One team works for every project of the install: its
 * bots, routines and cards belong to this project, and they read and work on the others by id.
 * TEAM_PROJECT_ID names it (TELEGRAM_PROJECT_ID, the name the setting had before, still works);
 * without it, the oldest project, so creating a project never moves the team or the panel.
 */
export function chooseTeamProject(
  oldestFirst: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string {
  const chosen = (env.TEAM_PROJECT_ID ?? env.TELEGRAM_PROJECT_ID)?.trim()
  if (oldestFirst.length === 0) throw new Error('There is no project yet, so there is no team')
  if (!chosen) return oldestFirst[0]!
  if (!oldestFirst.includes(chosen)) {
    throw new Error(`TEAM_PROJECT_ID names project ${chosen}, which does not exist`)
  }
  return chosen
}

/** The id of the project the marketing team lives in. */
export async function teamProjectId(db: Database, env: NodeJS.ProcessEnv = process.env) {
  const rows = await db.select({ id: projects.id }).from(projects).orderBy(asc(projects.createdAt))
  return chooseTeamProject(
    rows.map((r) => r.id),
    env,
  )
}
