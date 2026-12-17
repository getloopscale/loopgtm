/**
 * The pure parts of the overview (the home screen): the 28 days it charts, the daily numbers laid
 * on those days, what was published when, the latest AI answer to each prompt, and what waits for
 * the owner. Everything here takes rows and returns rows.
 */
import type {
  GooglePermissions,
  OverviewChannelCount,
  OverviewNeed,
  OverviewView,
  SocialPlatform,
} from '../../shared/panel'
import { weekStart } from '../analytics/cloudflare'

const DAY_MS = 86_400_000

/** The overview charts four weeks of days: enough for two rolling 7 day windows and a trend. */
export const OVERVIEW_DAYS = 28

const shiftDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** The 28 complete days before `today`, oldest first. Today is still running, so it is left out. */
export function overviewDays(today: string): string[] {
  return Array.from({ length: OVERVIEW_DAYS }, (_, i) => shiftDays(today, i - OVERVIEW_DAYS))
}

/** A value per day of `days` from rows keyed by day, added up; a day with no row counts zero. */
export function perDay<R extends { day: string }>(
  days: string[],
  rows: R[],
  value: (row: R) => number,
): number[] {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(row.day, (totals.get(row.day) ?? 0) + value(row))
  return days.map((day) => totals.get(day) ?? 0)
}

type SearchRow = { day: string; clicks: number; impressions: number; position: number }

/**
 * Search Console's numbers per day. It leaves out days without impressions, which are zero, and
 * the newest days it has not reported yet, which are unknown: those after its last row are null.
 */
export function searchPerDay(days: string[], rows: SearchRow[]): OverviewSearchDaily {
  const byDay = new Map(rows.map((r) => [r.day, r]))
  const last = rows.reduce((max, r) => (r.day > max ? r.day : max), '')
  const pick = (value: (r: SearchRow) => number | null) =>
    days.map((day) => {
      const row = byDay.get(day)
      if (row) return value(row)
      return day > last ? null : value({ day, clicks: 0, impressions: 0, position: 0 })
    })
  return {
    impressions: pick((r) => r.impressions),
    clicks: pick((r) => r.clicks),
    position: pick((r) => (r.impressions > 0 ? Math.round(r.position * 10) / 10 : null)),
  }
}

type OverviewSearchDaily = Extract<OverviewView['search'], { state: 'ok' }>['value']

const channelCounts = (rows: { channel: string; published: number }[]): OverviewChannelCount[] => {
  const totals = new Map<string, number>()
  for (const r of rows) totals.set(r.channel, (totals.get(r.channel) ?? 0) + r.published)
  return [...totals].map(([channel, count]) => ({ channel, count }))
}

/**
 * What went out, from rows per day and channel: the days of the window something was published,
 * and every week that touches the window, from its Monday.
 */
export function publishedView(
  days: string[],
  rows: { day: string; channel: string; published: number }[],
): OverviewView['published'] {
  const inWindow = new Set(days)
  const dayList = [...new Set(rows.map((r) => r.day))]
    .filter((day) => inWindow.has(day))
    .sort()
    .map((day) => ({ day, channels: channelCounts(rows.filter((r) => r.day === day)) }))
  const weeks: string[] = []
  for (let week = weekStart(days[0]!); week <= days.at(-1)!; week = shiftDays(week, 7)) {
    weeks.push(week)
  }
  return {
    days: dayList,
    weeks: weeks.map((week) => ({
      week,
      channels: channelCounts(rows.filter((r) => weekStart(r.day) === week)),
    })),
  }
}

type PromptAnswers = {
  id: string
  prompt: string
  enabled: boolean
  answers: { engine: string; askedAt: Date; domainCited: boolean | null; error: string | null }[]
}

/**
 * The latest answer of each assistant to each enabled prompt: cited, not cited, or null when it
 * never answered or its answer failed. Missing when no prompt has an answer yet.
 */
export function geoGrid(prompts: PromptAnswers[]): OverviewView['geo'] {
  const enabled = prompts.filter((p) => p.enabled)
  if (enabled.length === 0) return { state: 'missing', reason: 'no_prompts' }
  const answers = enabled.flatMap((p) => p.answers.filter((a) => !a.error))
  if (answers.length === 0) return { state: 'missing', reason: 'not_run' }
  const engines = [...new Set(answers.map((a) => a.engine))].sort()
  const askedAt = answers.reduce(
    (max, a) => (a.askedAt > max ? a.askedAt : max),
    answers[0]!.askedAt,
  )
  return {
    state: 'ok',
    value: {
      engines,
      askedAt: askedAt.toISOString(),
      prompts: enabled.map((p) => ({
        id: p.id,
        prompt: p.prompt,
        cited: engines.map((engine) => {
          const latest = p.answers
            .filter((a) => a.engine === engine && !a.error)
            .reduce<PromptAnswers['answers'][number] | null>(
              (best, a) => (!best || a.askedAt > best.askedAt ? a : best),
              null,
            )
          return latest ? latest.domainCited : null
        }),
      })),
    },
  }
}

type Answer = { engine: string; askedAt: Date; domainCited: boolean | null; error: string | null }

/** Per engine, in how many prompts its latest answer cites the site. Failed answers do not count. */
export function geoSummary(prompts: { answers: Answer[] }[]) {
  const totals = new Map<string, { cited: number; asked: number }>()
  for (const { answers } of prompts) {
    const latest = new Map<string, Answer>()
    for (const a of answers) {
      if (a.error) continue
      const seen = latest.get(a.engine)
      if (!seen || a.askedAt > seen.askedAt) latest.set(a.engine, a)
    }
    for (const [engine, a] of latest) {
      const total = totals.get(engine) ?? { cited: 0, asked: 0 }
      total.asked++
      if (a.domainCited) total.cited++
      totals.set(engine, total)
    }
  }
  return [...totals]
    .map(([engine, t]) => ({ engine, ...t }))
    .sort((a, b) => a.engine.localeCompare(b.engine))
}

export type NeedsInput = {
  waitingCards: number
  failedCards: number
  failedRuns: number
  chatgptConnected: boolean
  social: { platform: SocialPlatform; configured: boolean; connected: boolean }[]
  google:
    | { state: 'connected'; permissions: GooglePermissions }
    | { state: 'not_connected' | 'not_configured' | 'failed' }
}

/** What waits for the owner, most pressing first: cards to approve, failures, then connections. */
export function needsOf(input: NeedsInput): OverviewNeed[] {
  const needs: OverviewNeed[] = []
  if (input.waitingCards > 0) needs.push({ kind: 'cards', count: input.waitingCards })
  if (input.failedCards > 0) needs.push({ kind: 'failed_cards', count: input.failedCards })
  if (input.failedRuns > 0) needs.push({ kind: 'failed_runs', count: input.failedRuns })
  if (!input.chatgptConnected) needs.push({ kind: 'chatgpt' })
  for (const s of input.social) {
    if (s.configured && !s.connected) needs.push({ kind: 'connect', platform: s.platform })
  }
  const { google } = input
  if (google.state === 'not_connected') needs.push({ kind: 'google', reason: 'not_connected' })
  if (google.state === 'failed') needs.push({ kind: 'google', reason: 'failed' })
  if (google.state === 'connected' && Object.values(google.permissions).some((p) => !p)) {
    needs.push({ kind: 'google', reason: 'missing_permission' })
  }
  return needs
}
