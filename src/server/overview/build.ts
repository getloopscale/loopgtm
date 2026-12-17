/**
 * The overview of one project, the home screen of the panel: the numbers of the last 28 complete
 * days per day, what went out when, the latest AI answers and site findings, what the agents did,
 * and the diagnosis read from all of it. Visits, sign ups and Google come from Cloudflare and
 * Search Console, so their answer is kept for a few minutes while the page refreshes every minute.
 */
import type { GoogleStatus, OverviewView, SocialPlatform } from '../../shared/panel'
import type { DailySources } from '../analytics/project'
import { weekStart } from '../analytics/cloudflare'
import { publishedByDay } from '../analytics/published'
import type { Database } from '../db'

import { diagnose } from './diagnosis'
import { readActivity, readCardCounts, readOpenFindings } from './read'
import { geoGrid, needsOf, overviewDays, perDay, publishedView, searchPerDay } from './summary'

const DAY_MS = 86_400_000
/** The activity covers a week; failures count when they happened in the last day. */
const ACTIVITY_DAYS = 7
const ACTIVITY_SHOWN = 6
const OUTSIDE_TTL_MS = 5 * 60_000

export type OverviewDeps = {
  db: Database
  now: () => Date
  /** Visits, sign ups and Google Search per day, from `from` to `to` inclusive. */
  daily: (projectId: string, range: { from: string; to: string }) => Promise<DailySources>
  google: () => Promise<GoogleStatus>
  chatgptConnected: () => boolean
  social: () => { platform: SocialPlatform; configured: boolean; connected: boolean }[]
  geo: (projectId: string) => Promise<
    {
      id: string
      prompt: string
      enabled: boolean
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

/** Forgets the remembered daily numbers, for tests. */
export function forgetOverviewCache() {
  kept.clear()
}

export async function buildOverview(projectId: string, deps: OverviewDeps): Promise<OverviewView> {
  const now = deps.now()
  const days = overviewDays(now.toISOString().slice(0, 10))
  const from = days[0]!
  const to = days.at(-1)!
  const [activity, cards, findings, daily, published, google, chatgpt, geo] = await Promise.all([
    readActivity(deps.db, projectId, new Date(now.getTime() - ACTIVITY_DAYS * DAY_MS)),
    readCardCounts(deps.db, projectId),
    readOpenFindings(deps.db, projectId),
    // The key holds the first day, so the numbers move on when the day does.
    remembered(`daily:${projectId}:${from}`, now.getTime(), () =>
      deps.daily(projectId, { from, to }),
    ),
    publishedByDay(deps.db, projectId, weekStart(from), to),
    deps.google(),
    deps.chatgptConnected(),
    deps.geo(projectId),
  ])
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString()
  const failedRuns = activity.filter(
    (a) => a.state === 'failed' && a.source !== 'draft' && a.at >= dayAgo,
  ).length
  const needs = needsOf({
    waitingCards: cards.waiting,
    failedCards: cards.failed,
    failedRuns,
    chatgptConnected: chatgpt,
    social: deps.social(),
    google:
      google.state === 'connected'
        ? { state: 'connected', permissions: google.permissions }
        : { state: google.state },
  })

  const { visits, signups, search } = daily
  const numbers: Omit<OverviewView, 'projectId' | 'generatedAt' | 'activity' | 'diagnosis'> = {
    days,
    visits:
      visits.state === 'ok'
        ? { state: 'ok', value: { daily: perDay(days, visits.days, (d) => d.visits) } }
        : visits,
    signups:
      signups.state === 'ok'
        ? { state: 'ok', value: { daily: perDay(days, signups.days, (d) => d.signups) } }
        : signups,
    search:
      search.state === 'ok'
        ? { state: 'ok', value: searchPerDay(days, search.days) }
        : { state: 'missing', reason: search.state === 'failed' ? search.error : search.state },
    published: publishedView(days, published),
    geo: geoGrid(geo),
    audit: findings ? { state: 'ok', value: findings } : { state: 'missing', reason: 'no_audit' },
  }
  return {
    projectId,
    generatedAt: now.toISOString(),
    ...numbers,
    activity: activity.slice(0, ACTIVITY_SHOWN),
    diagnosis: diagnose({ ...numbers, needs }),
  }
}
