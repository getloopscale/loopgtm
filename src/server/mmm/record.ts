import { eq } from 'drizzle-orm'

import type { SearchWeekView } from '../../shared/panel'
import {
  cloudflareConfig,
  fetchSignups,
  fetchVisits,
  siteHosts,
  visitsKeptFrom,
  type DayVisits,
} from '../analytics/cloudflare'
import { publishedByWeek } from '../analytics/published'
import type { Database } from '../db'
import { projects } from '../db/schema'
import { searchConsoleState } from '../google/search-console'

import { assembleWeeks, completeWeeks, HISTORY_WEEKS, saveWeeks } from './history'

const log = (msg: string, fields: Record<string, unknown>) =>
  console.error(JSON.stringify({ level: 'error', msg, ...fields }))

/**
 * Reads the last two years of complete weeks from the sources and writes them to the history.
 * Sign ups are the outcome the model explains, so without the waiting list it throws; visits and
 * Google clicks are only context, so a failure there is logged and the week keeps a null.
 */
export async function recordHistory(db: Database, projectId: string, today: string) {
  const cloudflare = cloudflareConfig()
  if ('missing' in cloudflare) {
    throw new Error(
      `Marketing history needs the waiting list: missing ${cloudflare.missing.join(', ')}`,
    )
  }
  const [project] = await db
    .select({ siteUrl: projects.siteUrl, signupsDatabaseId: projects.signupsDatabaseId })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) throw new Error(`Marketing history: no project ${projectId}`)
  if (!project.signupsDatabaseId) {
    throw new Error(
      `Marketing history needs a sign up source: project ${projectId} has no sign up database set on Setup`,
    )
  }
  const weeks = completeWeeks(today, HISTORY_WEEKS)
  const from = weeks[0]!
  const lastDay = new Date(Date.parse(`${weeks.at(-1)}T00:00:00Z`) + 6 * 86_400_000)
  const to = lastDay.toISOString().slice(0, 10)

  const signups = (
    await fetchSignups({ ...cloudflare.config, databaseId: project.signupsDatabaseId, from })
  ).filter((s) => s.day <= to)
  const published = await publishedByWeek(db, projectId, from)

  let visits: DayVisits[] | null = null
  const visitsFrom = visitsKeptFrom(today)
  try {
    visits = await fetchVisits({
      ...cloudflare.config,
      hosts: siteHosts(project.siteUrl),
      from: from > visitsFrom ? from : visitsFrom,
      to,
    })
  } catch (error) {
    log('mmm.history.visits', { projectId, error: (error as Error).message })
  }

  let search: SearchWeekView[] | null = null
  const state = await searchConsoleState({ siteUrl: project.siteUrl, from, to })
  if (state.state === 'ok') search = state.weeks
  else if (state.state === 'failed') {
    log('mmm.history.search_console', { projectId, error: state.error })
  }

  const rows = assembleWeeks(weeks, { signups, published, visits, visitsFrom, search })
  await saveWeeks(db, projectId, rows)
  return rows.length
}
