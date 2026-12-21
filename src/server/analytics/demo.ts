import type { AnalyticsView } from '../../shared/panel'
import { searchConsoleWeeks, type SearchDay } from '../google/search-console'

import type { DaySignups, DayVisits } from './cloudflare'
import type { DailySources } from './project'
import type { WeekPublished } from './published'
import { analyticsReport } from './report'

/**
 * Sample analytics for a made up coffee roaster, Brewline Coffee, served in place of Cloudflare
 * and Google Search Console when LOOPGTM_DEMO_DATA is on. It lets someone try the analyst bot, the
 * charts and the citations without connecting any account, and lets demos run on numbers that
 * belong to nobody. The days go through the same weekly aggregation as the real sources, and the
 * site name says "sample data" so a citation never passes for a real reading.
 */

export const DEMO_DATA_VARIABLE = 'LOOPGTM_DEMO_DATA'
export const DEMO_HOST = 'brewline.example'
export const DEMO_SAMPLE_LABEL = 'sample data'
export const DEMO_SITE = `${DEMO_HOST} (${DEMO_SAMPLE_LABEL})`

/** Days Google Search Console runs behind, as the real property does. */
export const DEMO_SEARCH_LAG_DAYS = 2

/** True when the operator turned the sample data on; any value other than 1, true, 0 or false is refused. */
export function demoDataEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[DEMO_DATA_VARIABLE]?.trim().toLowerCase()
  if (raw === undefined || raw === '' || raw === '0' || raw === 'false') return false
  if (raw === '1' || raw === 'true') return true
  throw new Error(
    `${DEMO_DATA_VARIABLE} must be 1, true, 0 or false; got "${env[DEMO_DATA_VARIABLE]}"`,
  )
}

let warned = false

/** Says once per process that every project now shows sample analytics. */
export function warnDemoData() {
  if (warned) return
  warned = true
  console.warn(
    JSON.stringify({
      level: 'warn',
      msg: 'analytics.demo_data',
      detail: `${DEMO_DATA_VARIABLE} is on: every project shows the sample analytics of ${DEMO_HOST}, not its own.`,
    }),
  )
}

const DAY_MS = 86_400_000
const toTime = (day: string) => Date.parse(`${day}T00:00:00Z`)
const addDays = (day: string, n: number) =>
  new Date(toTime(day) + n * DAY_MS).toISOString().slice(0, 10)

/** Weekly growth of the sample site's traffic. */
const WEEKLY_GROWTH = 1.25
const GROWTH_PER_DAY = Math.log(WEEKLY_GROWTH) / 7
/** Visits on today's weekday mean; the curve stops falling this far back. */
const VISITS_TODAY = 2700
const OLDEST_AGE_DAYS = 150
/** Monday first: a shop sells less on weekends. */
const WEEKDAY = [1.0, 1.05, 1.04, 1.02, 0.97, 0.82, 0.78]
const SOURCES: [string, number][] = [
  ['organic', 0.52],
  ['newsletter', 0.2],
  ['x', 0.16],
  ['linkedin', 0.12],
]

/** A fixed number in [0, 1) for a day and a salt, so the same day always reads the same. */
function jitter(day: string, salt: string): number {
  let hash = 2166136261
  for (const ch of `${salt}:${day}`) {
    hash ^= ch.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) / 2 ** 32
}

/** How far a day sits from today, in days, capped where the sample history starts. */
const ageOf = (day: string, today: string) =>
  Math.min(OLDEST_AGE_DAYS, Math.max(0, Math.round((toTime(today) - toTime(day)) / DAY_MS)))

/** 0 at the start of the sample history, 1 today. */
const progressOf = (age: number) => 1 - age / OLDEST_AGE_DAYS

function visitsOn(day: string, today: string): DayVisits {
  const age = ageOf(day, today)
  const weekday = (new Date(toTime(day)).getUTCDay() + 6) % 7
  const noise = 0.94 + 0.12 * jitter(day, 'visits')
  const visits = Math.round(
    VISITS_TODAY * Math.exp(-GROWTH_PER_DAY * age) * WEEKDAY[weekday]! * noise,
  )
  const pagesPerVisit = 2.3 + 0.4 * progressOf(age) + 0.2 * jitter(day, 'pages')
  return { day, visits, pageViews: Math.round(visits * pagesPerVisit) }
}

function signupsOn(visits: DayVisits, today: string): DaySignups[] {
  const conversion = 0.018 + 0.016 * progressOf(ageOf(visits.day, today))
  const total = visits.visits * conversion
  return SOURCES.map(([source, share]) => ({
    day: visits.day,
    source,
    signups: Math.round(total * share + jitter(visits.day, source) - 0.5),
  })).filter((s) => s.signups > 0)
}

function searchOn(visits: DayVisits, today: string): SearchDay {
  const age = ageOf(visits.day, today)
  const clicks = Math.round(visits.visits * (0.4 + 0.04 * jitter(visits.day, 'clicks')))
  const ctr = 0.021 + 0.019 * progressOf(age)
  const position = 5.4 + 12.4 * (1 - Math.exp(-age / 45)) + 0.6 * jitter(visits.day, 'position')
  return {
    day: visits.day,
    clicks,
    impressions: Math.round(clicks / ctr),
    position: Math.round(position * 10) / 10,
  }
}

/** Every sample day from `from` to `to` inclusive; Search Console stops `DEMO_SEARCH_LAG_DAYS` before today. */
export function demoDays(range: { from: string; to: string }, today: string) {
  const visits: DayVisits[] = []
  for (let day = range.from; day <= range.to && day <= today; day = addDays(day, 1)) {
    visits.push(visitsOn(day, today))
  }
  const searchUntil = addDays(today, -DEMO_SEARCH_LAG_DAYS)
  return {
    visits,
    signups: visits.flatMap((v) => signupsOn(v, today)),
    search: visits.filter((v) => v.day <= searchUntil).map((v) => searchOn(v, today)),
  }
}

/** The analytics view of the last `weeks` weeks on sample data, built like the real one. */
export async function demoAnalytics(deps: {
  weeks: number
  today: string
  published: (from: string) => Promise<WeekPublished[]>
}): Promise<AnalyticsView> {
  const { today } = deps
  const report = await analyticsReport({
    weeks: deps.weeks,
    today,
    cloudflare: { config: { token: 'sample', accountId: 'sample' } },
    hosts: [DEMO_HOST],
    visits: async (range) => demoDays(range, today).visits,
    signups: async ({ from }) => demoDays({ from, to: today }, today).signups,
    // The sample site has no short links, so the page says so instead of inventing clicks.
    clicks: async () => null,
    published: deps.published,
    searchConsole: async (range) => ({
      state: 'ok',
      site: DEMO_HOST,
      weeks: searchConsoleWeeks(demoDays(range, today).search),
    }),
  })
  return { ...report, sample: DEMO_SAMPLE_LABEL }
}

/** The daily sources of the overview on sample data. */
export function demoDaily(range: { from: string; to: string }, today: string): DailySources {
  const days = demoDays(range, today)
  return {
    visits: { state: 'ok', days: days.visits },
    signups: { state: 'ok', days: days.signups },
    search: { state: 'ok', site: DEMO_SITE, days: days.search },
  }
}
