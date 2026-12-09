/**
 * The pure parts of the overview (the home screen): which week the numbers count, how a number
 * compares with the week before, which tracked keywords moved, how often each AI assistant cites
 * the site, and what waits for the owner. Everything here takes rows and returns rows.
 */
import type { GooglePermissions, OverviewMetric, OverviewNeed } from '../../shared/panel'
import { weekStart } from '../analytics/cloudflare'

const DAY_MS = 86_400_000

const shiftDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/** The Monday of the last full week before `today`: the current week is still running. */
export function lastFullWeek(today: string): string {
  return shiftDays(weekStart(today), -7)
}

/**
 * The value of the last full week, the value of the week before, and the values of every full week
 * as the trend. A missing week or a null value is unknown, never zero.
 */
export function weekMetric<W extends { week: string }>(
  weeks: W[],
  fullWeek: string,
  value: (week: W) => number | null,
): OverviewMetric {
  const of = (week: string) => {
    const row = weeks.find((w) => w.week === week)
    return row ? value(row) : null
  }
  const series = weeks
    .filter((w) => w.week <= fullWeek)
    .sort((a, b) => a.week.localeCompare(b.week))
    .map(value)
    .filter((v): v is number => v !== null)
  return { current: of(fullWeek), previous: of(shiftDays(fullWeek, -7)), series }
}

type KeywordDays = { days: { day: string; position: number }[] }

/**
 * How many tracked keywords rose or fell: the latest position against the latest one at least a
 * week before it. A lower position is better, so going from 12 to 8 is up.
 */
export function keywordMoves(keywords: KeywordDays[]): {
  tracked: number
  up: number
  down: number
} {
  let up = 0
  let down = 0
  for (const { days } of keywords) {
    const latest = days.at(-1)
    if (!latest) continue
    const weekBefore = shiftDays(latest.day, -7)
    const earlier = days.filter((d) => d.day <= weekBefore).at(-1)
    if (!earlier) continue
    if (latest.position < earlier.position) up++
    else if (latest.position > earlier.position) down++
  }
  return { tracked: keywords.length, up, down }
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
  social: { platform: 'linkedin' | 'x'; configured: boolean; connected: boolean }[]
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
