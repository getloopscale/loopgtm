import { asc } from 'drizzle-orm'

import type { Database } from '../db'
import { projects } from '../db/schema'

/**
 * The project whose bots answer on Telegram: the one TELEGRAM_PROJECT_ID names, or the only
 * project when there is one. With several projects and no choice, it fails instead of guessing.
 */
export function chooseTelegramProject(
  projectIds: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string {
  const chosen = env.TELEGRAM_PROJECT_ID?.trim()
  if (chosen) {
    if (!projectIds.includes(chosen)) {
      throw new Error(`TELEGRAM_PROJECT_ID names project ${chosen}, which does not exist`)
    }
    return chosen
  }
  if (projectIds.length === 0) throw new Error('There is no project yet, so no bot can answer')
  if (projectIds.length > 1) {
    throw new Error(
      `There are ${projectIds.length} projects; set TELEGRAM_PROJECT_ID to the one whose bots answer on Telegram`,
    )
  }
  return projectIds[0]!
}

/** The id of the project whose bots answer on Telegram. */
export async function telegramProjectId(db: Database, env: NodeJS.ProcessEnv = process.env) {
  const rows = await db.select({ id: projects.id }).from(projects).orderBy(asc(projects.createdAt))
  return chooseTelegramProject(
    rows.map((r) => r.id),
    env,
  )
}
