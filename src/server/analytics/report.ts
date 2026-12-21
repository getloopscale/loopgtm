import type { AnalyticsView } from '../../shared/panel'

import {
  visitsKeptFrom,
  weeklyClicks,
  weeklyReport,
  weekStart,
  type CloudflareConfig,
  type DayClicks,
  type DaySignups,
  type DayVisits,
} from './cloudflare'
import type { WeekPublished } from './published'

export type AnalyticsReport = AnalyticsView

/**
 * The analytics of the last `weeks` weeks, counting the current one. A Cloudflare failure is shown
 * on the page with its message, and logged, so the rest of the page still loads.
 */
export async function analyticsReport(deps: {
  weeks: number
  today: string
  cloudflare: { config: CloudflareConfig } | { missing: string[] }
  /** The hosts whose visits count for the project, named when Web Analytics has none. */
  hosts: string[]
  visits: (range: { from: string; to: string }) => Promise<DayVisits[]>
  /** Null when the project has no sign up source connected. */
  signups: ((range: { from: string }) => Promise<DaySignups[]>) | null
  /**
   * Short link clicks since `from`, null inside when the sign up database does not count them.
   * Null itself when the project has no sign up database.
   */
  clicks: ((range: { from: string }) => Promise<DayClicks[] | null>) | null
  published: (from: string) => Promise<WeekPublished[]>
  /** Never throws: it answers the state the page shows. */
  searchConsole: (range: { from: string; to: string }) => Promise<AnalyticsReport['searchConsole']>
}): Promise<AnalyticsReport> {
  const start = new Date(`${weekStart(deps.today)}T00:00:00Z`)
  start.setUTCDate(start.getUTCDate() - 7 * (deps.weeks - 1))
  const from = start.toISOString().slice(0, 10)

  let cloudflare: AnalyticsReport['cloudflare']
  if ('missing' in deps.cloudflare) {
    cloudflare = { state: 'not_configured', missing: deps.cloudflare.missing }
  } else {
    try {
      const visitsFrom = visitsKeptFrom(deps.today)
      const visits = await deps.visits({
        from: from > visitsFrom ? from : visitsFrom,
        to: deps.today,
      })
      if (visits.length === 0) {
        cloudflare = { state: 'no_data', hosts: deps.hosts }
      } else {
        const signups = deps.signups ? await deps.signups({ from }) : null
        cloudflare = {
          state: 'ok',
          signupsConnected: signups !== null,
          weeks: weeklyReport(visits, signups, visitsFrom),
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(JSON.stringify({ level: 'error', msg: 'analytics.cloudflare', error: message }))
      cloudflare = { state: 'failed', error: message }
    }
  }
  const shortLinks = await shortLinkClicks(deps, from)
  const searchConsole = await deps.searchConsole({ from, to: deps.today })
  return { from, cloudflare, searchConsole, shortLinks, published: await deps.published(from) }
}

/** The short link clicks of the report; a failure is shown with its message, and logged. */
async function shortLinkClicks(
  deps: {
    cloudflare: { config: CloudflareConfig } | { missing: string[] }
    clicks: Parameters<typeof analyticsReport>[0]['clicks']
  },
  from: string,
): Promise<AnalyticsReport['shortLinks']> {
  if (deps.clicks === null) return { state: 'not_connected' }
  if ('missing' in deps.cloudflare) {
    return {
      state: 'failed',
      error: `Cloudflare is not configured: ${deps.cloudflare.missing.join(', ')}`,
    }
  }
  try {
    const days = await deps.clicks({ from })
    return days === null ? { state: 'not_tracked' } : { state: 'ok', weeks: weeklyClicks(days) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(JSON.stringify({ level: 'error', msg: 'analytics.short_links', error: message }))
    return { state: 'failed', error: message }
  }
}
