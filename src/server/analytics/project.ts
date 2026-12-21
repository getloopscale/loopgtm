import { eq } from 'drizzle-orm'

import type { AnalyticsView } from '../../shared/panel'
import { getDb } from '../db'
import { projects } from '../db/schema'
import {
  searchConsoleDayState,
  searchConsoleState,
  type SearchConsoleDayState,
} from '../google/search-console'

import {
  cloudflareConfig,
  fetchShortLinkClicks,
  fetchSignups,
  type DaySignups,
  type DayVisits,
  fetchVisits,
  IGNORED_VARIABLES,
  siteHosts,
} from './cloudflare'
import { demoAnalytics, demoDaily, demoDataEnabled, warnDemoData } from './demo'
import { publishedByWeek } from './published'
import { analyticsReport } from './report'

let warnedIgnored = false

/** Says once per process that a variable of LoopGTM 0.5 and earlier is set but no longer read. */
function warnIgnoredVariables(env: NodeJS.ProcessEnv = process.env) {
  const set = IGNORED_VARIABLES.filter((name) => env[name])
  if (warnedIgnored || set.length === 0) return
  warnedIgnored = true
  console.warn(
    JSON.stringify({
      level: 'warn',
      msg: 'analytics.ignored_variables',
      variables: set,
      detail:
        'Visits now follow each project site; set the sign up database on the project Setup page.',
    }),
  )
}

/** The analytics of one project for its last `weeks` weeks, as the page and the CMO chat read them. */
export async function projectAnalytics(projectId: string, weeks: number): Promise<AnalyticsView> {
  warnIgnoredVariables()
  const [project] = await getDb()
    .select({ siteUrl: projects.siteUrl, signupsDatabaseId: projects.signupsDatabaseId })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  if (demoDataEnabled()) {
    warnDemoData()
    return demoAnalytics({
      weeks,
      today: new Date().toISOString().slice(0, 10),
      published: (from) => publishedByWeek(getDb(), projectId, from),
    })
  }
  const cloudflare = cloudflareConfig()
  const hosts = siteHosts(project.siteUrl)
  const databaseId = project.signupsDatabaseId
  return analyticsReport({
    weeks,
    today: new Date().toISOString().slice(0, 10),
    cloudflare,
    hosts,
    visits: ({ from, to }) => {
      if (!('config' in cloudflare)) throw new Error('Cloudflare is not configured')
      return fetchVisits({ ...cloudflare.config, hosts, from, to })
    },
    signups: databaseId
      ? ({ from }) => {
          if (!('config' in cloudflare)) throw new Error('Cloudflare is not configured')
          return fetchSignups({ ...cloudflare.config, databaseId, from })
        }
      : null,
    clicks: databaseId
      ? ({ from }) => {
          if (!('config' in cloudflare)) throw new Error('Cloudflare is not configured')
          return fetchShortLinkClicks({ ...cloudflare.config, databaseId, from })
        }
      : null,
    published: (from) => publishedByWeek(getDb(), projectId, from),
    searchConsole: ({ from, to }) => searchConsoleState({ siteUrl: project.siteUrl, from, to }),
  })
}

type Missing = { state: 'missing'; reason: string }

/** The daily numbers of one project between two days, each source with its own state. */
export type DailySources = {
  visits: { state: 'ok'; days: DayVisits[] } | Missing
  /** `not_connected` when the project has no sign up database set. */
  signups: { state: 'ok'; days: DaySignups[] } | Missing
  search: SearchConsoleDayState
}

const failed = (source: string, error: unknown): Missing => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(JSON.stringify({ level: 'error', msg: `overview.${source}`, error: message }))
  return { state: 'missing', reason: message }
}

/**
 * Visits, sign ups and Google Search per day for one project, from `from` to `to` inclusive. A
 * source that fails says why and the others still answer.
 */
export async function projectDaily(
  projectId: string,
  range: { from: string; to: string },
): Promise<DailySources> {
  const [project] = await getDb()
    .select({ siteUrl: projects.siteUrl, signupsDatabaseId: projects.signupsDatabaseId })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  if (demoDataEnabled()) {
    warnDemoData()
    return demoDaily(range, new Date().toISOString().slice(0, 10))
  }
  const cloudflare = cloudflareConfig()
  const databaseId = project.signupsDatabaseId
  const visits = async (): Promise<DailySources['visits']> => {
    if (!('config' in cloudflare)) return { state: 'missing', reason: 'not_configured' }
    try {
      const days = await fetchVisits({
        ...cloudflare.config,
        hosts: siteHosts(project.siteUrl),
        ...range,
      })
      return days.length > 0 ? { state: 'ok', days } : { state: 'missing', reason: 'no_data' }
    } catch (error) {
      return failed('visits', error)
    }
  }
  const signups = async (): Promise<DailySources['signups']> => {
    if (!('config' in cloudflare)) return { state: 'missing', reason: 'not_configured' }
    if (!databaseId) return { state: 'missing', reason: 'not_connected' }
    try {
      const days = await fetchSignups({ ...cloudflare.config, databaseId, from: range.from })
      return { state: 'ok', days: days.filter((d) => d.day <= range.to) }
    } catch (error) {
      return failed('signups', error)
    }
  }
  const [v, s, search] = await Promise.all([
    visits(),
    signups(),
    searchConsoleDayState({ siteUrl: project.siteUrl, ...range }),
  ])
  return { visits: v, signups: s, search }
}
