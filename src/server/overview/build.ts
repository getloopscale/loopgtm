/**
 * The overview of one project, the home screen of the panel: what waits for the owner, what the
 * agents did, the last full week's numbers next to the week before, the posts about to go out, and
 * the state of SEO and of the AI assistants. Analytics calls Cloudflare and Search Console, so its
 * answer is kept for a few minutes while the page refreshes every minute.
 */
import type { AnalyticsView, DraftStatus, GoogleStatus, OverviewView } from '../../shared/panel'
import type { Database } from '../db'

import { readActivity, readCardCounts, readLatestAudit, readUpcoming } from './read'
import { geoSummary, keywordMoves, lastFullWeek, needsOf, weekMetric } from './summary'

const DAY_MS = 86_400_000
/** The activity covers a week; failures count when they happened in the last day. */
const ACTIVITY_DAYS = 7
const ACTIVITY_SHOWN = 6
const UPCOMING_DAYS = 7
/** Nine weeks back from today hold eight full weeks of trend. */
const WEEKS = 9
const OUTSIDE_TTL_MS = 5 * 60_000

const DRAFT_STATUSES: readonly DraftStatus[] = [
  'draft',
  'approved',
  'scheduled',
  'publishing',
  'published',
  'skipped',
  'failed',
  'needs_check',
]
const isDraftStatus = (status: string): status is DraftStatus =>
  DRAFT_STATUSES.some((s) => s === status)

export type OverviewDeps = {
  db: Database
  now: () => Date
  analytics: (projectId: string, weeks: number) => Promise<AnalyticsView>
  google: () => Promise<GoogleStatus>
  chatgptConnected: () => boolean
  social: () => { platform: 'linkedin' | 'x'; configured: boolean; connected: boolean }[]
  ranks: (projectId: string) => Promise<{ days: { day: string; position: number }[] }[]>
  geo: (projectId: string) => Promise<
    {
      answers: {
        engine: string
        askedAt: Date
        domainCited: boolean | null
        error: string | null
      }[]
    }[]
  >
}

const kept = new Map<string, { until: number; value: Promise<unknown> }>()

/** The answer of an outside call, reused for a few minutes; a failed call is not kept. */
function remembered<T>(key: string, now: number, load: () => Promise<T>): Promise<T> {
  const hit = kept.get(key)
  if (hit && hit.until > now) return hit.value as Promise<T>
  const value = load()
  kept.set(key, { until: now + OUTSIDE_TTL_MS, value })
  value.catch(() => kept.delete(key))
  return value
}

/** Forgets the remembered analytics, for tests. */
export function forgetOverviewCache() {
  kept.clear()
}

export async function buildOverview(projectId: string, deps: OverviewDeps): Promise<OverviewView> {
  const now = deps.now()
  const today = now.toISOString().slice(0, 10)
  const week = lastFullWeek(today)
  const [activity, cards, upcoming, audit, analytics, google, chatgpt, ranks, geo] =
    await Promise.all([
      readActivity(deps.db, projectId, new Date(now.getTime() - ACTIVITY_DAYS * DAY_MS)),
      readCardCounts(deps.db, projectId),
      readUpcoming(deps.db, projectId, now, new Date(now.getTime() + UPCOMING_DAYS * DAY_MS)),
      readLatestAudit(deps.db, projectId),
      remembered(`analytics:${projectId}`, now.getTime(), () => deps.analytics(projectId, WEEKS)),
      deps.google(),
      deps.chatgptConnected(),
      deps.ranks(projectId),
      deps.geo(projectId),
    ])
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString()
  const failedRuns = activity.filter(
    (a) => a.state === 'failed' && a.source !== 'draft' && a.at >= dayAgo,
  ).length

  const cf = analytics.cloudflare
  const sc = analytics.searchConsole
  return {
    projectId,
    generatedAt: now.toISOString(),
    week,
    needs: needsOf({
      waitingCards: cards.waiting,
      failedCards: cards.failed,
      failedRuns,
      chatgptConnected: chatgpt,
      social: deps.social(),
      google:
        google.state === 'connected'
          ? { state: 'connected', permissions: google.permissions }
          : { state: google.state },
    }),
    activity: activity.slice(0, ACTIVITY_SHOWN),
    traffic:
      cf.state === 'ok'
        ? {
            state: 'ok',
            value: {
              visits: weekMetric(cf.weeks, week, (w) => w.visits),
              signups: weekMetric(cf.weeks, week, (w) => w.signups),
            },
          }
        : { state: 'missing', reason: cf.state === 'failed' ? cf.error : cf.state },
    search:
      sc.state === 'ok'
        ? {
            state: 'ok',
            value: {
              clicks: weekMetric(sc.weeks, week, (w) => w.clicks),
              position: weekMetric(sc.weeks, week, (w) => w.position),
            },
          }
        : { state: 'missing', reason: sc.state === 'failed' ? sc.error : sc.state },
    upcoming: upcoming.flatMap((u) =>
      isDraftStatus(u.status) ? [{ ...u, status: u.status }] : [],
    ),
    audit,
    keywords: keywordMoves(ranks),
    geo: geoSummary(geo),
  }
}
