import { eq } from 'drizzle-orm'

import type { AnalyticsView } from '../../shared/panel'
import { getDb } from '../db'
import { projects } from '../db/schema'
import { searchConsoleState } from '../google/search-console'

import {
  cloudflareConfig,
  fetchSignups,
  fetchVisits,
  IGNORED_VARIABLES,
  siteHosts,
} from './cloudflare'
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
    published: (from) => publishedByWeek(getDb(), projectId, from),
    searchConsole: ({ from, to }) => searchConsoleState({ siteUrl: project.siteUrl, from, to }),
  })
}
