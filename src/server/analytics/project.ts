import { eq } from 'drizzle-orm'

import type { AnalyticsView } from '../../shared/panel'
import { getDb } from '../db'
import { projects } from '../db/schema'
import { searchConsoleState } from '../google/search-console'

import { cloudflareConfig, fetchSignups, fetchVisits } from './cloudflare'
import { publishedByWeek } from './published'
import { analyticsReport } from './report'

/** The analytics of one project for its last `weeks` weeks, as the page and the CMO chat read them. */
export async function projectAnalytics(projectId: string, weeks: number): Promise<AnalyticsView> {
  const cloudflare = cloudflareConfig()
  return analyticsReport({
    weeks,
    today: new Date().toISOString().slice(0, 10),
    cloudflare,
    visits: ({ from, to }) => {
      if (!('config' in cloudflare)) throw new Error('Cloudflare is not configured')
      return fetchVisits({ ...cloudflare.config, from, to })
    },
    signups: ({ from }) => {
      if (!('config' in cloudflare)) throw new Error('Cloudflare is not configured')
      return fetchSignups({ ...cloudflare.config, from })
    },
    published: (from) => publishedByWeek(getDb(), projectId, from),
    searchConsole: async ({ from, to }) => {
      const [project] = await getDb()
        .select({ siteUrl: projects.siteUrl })
        .from(projects)
        .where(eq(projects.id, projectId))
      if (!project) return { state: 'no_property' }
      return searchConsoleState({ siteUrl: project.siteUrl, from, to })
    },
  })
}
