/**
 * The weekly history the marketing mix model is fitted on: sign ups from the waiting list (D1) and
 * the items each channel published (the approval queue), plus visits and Google clicks for context.
 * It is recorded in `marketing_weeks` each week, and the model is refitted on it.
 */
import { asc, eq } from 'drizzle-orm'

import type { MmmView, SearchWeekView } from '../../shared/panel'
import { weekStart, type DaySignups, type DayVisits } from '../analytics/cloudflare'
import type { WeekPublished } from '../analytics/published'
import type { Database } from '../db'
import { marketingModels, marketingWeeks } from '../db/schema'

import { fitMmm, readiness, type MmmWeek } from './model'

/** How far back a recording reaches: the two years the model can use at most. */
export const HISTORY_WEEKS = 104

const DAY_MS = 86_400_000

/** The Mondays of the `count` complete weeks before the week of `today`, oldest first. */
export function completeWeeks(today: string, count: number): string[] {
  const current = Date.parse(`${weekStart(today)}T00:00:00Z`)
  return Array.from({ length: count }, (_, i) =>
    new Date(current - (count - i) * 7 * DAY_MS).toISOString().slice(0, 10),
  )
}

export type RecordedWeek = {
  week: string
  signups: number
  published: Record<string, number>
  visits: number | null
  searchClicks: number | null
}

/**
 * One row per week in `weeks`, every one present even when nothing happened: a missing week is a
 * week of zeros to the model, not a gap. `visits` or `search` are null when that source gave nothing.
 */
export function assembleWeeks(
  weeks: string[],
  sources: {
    signups: DaySignups[]
    published: WeekPublished[]
    visits: DayVisits[] | null
    /** The first week Cloudflare still keeps visits for; earlier weeks get null. */
    visitsFrom?: string
    search: SearchWeekView[] | null
  },
): RecordedWeek[] {
  const rows = new Map<string, RecordedWeek>(
    weeks.map((week) => [
      week,
      {
        week,
        signups: 0,
        published: {},
        visits: sources.visits && (!sources.visitsFrom || week >= sources.visitsFrom) ? 0 : null,
        searchClicks: sources.search ? 0 : null,
      },
    ]),
  )
  for (const s of sources.signups) {
    const row = rows.get(weekStart(s.day))
    if (row) row.signups += s.signups
  }
  for (const p of sources.published) {
    const row = rows.get(p.week)
    if (row) row.published[p.channel] = (row.published[p.channel] ?? 0) + p.published
  }
  for (const v of sources.visits ?? []) {
    const row = rows.get(weekStart(v.day))
    if (row && row.visits !== null) row.visits += v.visits
  }
  for (const s of sources.search ?? []) {
    const row = rows.get(s.week)
    if (row && row.searchClicks !== null) row.searchClicks += s.clicks
  }
  return weeks.map((week) => rows.get(week)!)
}

/**
 * The history as the model reads it, from the first week anything happened: the empty weeks before
 * the site had sign ups or published anything say nothing about any channel, and counting them
 * would let a new project pass the minimum number of weeks on its first day.
 */
export function modelWeeks(rows: RecordedWeek[]): MmmWeek[] {
  const active = (row: RecordedWeek) =>
    row.signups > 0 || Object.values(row.published).some((n) => n > 0)
  const first = rows.findIndex(active)
  if (first < 0) return []
  return rows
    .slice(first)
    .map((row) => ({ week: row.week, outcome: row.signups, media: row.published }))
}

/** Writes the weeks, replacing what an earlier recording kept for the same weeks. */
export async function saveWeeks(db: Database, projectId: string, rows: RecordedWeek[]) {
  for (const row of rows) {
    const values = { ...row, projectId, recordedAt: new Date() }
    await db
      .insert(marketingWeeks)
      .values(values)
      .onConflictDoUpdate({ target: [marketingWeeks.projectId, marketingWeeks.week], set: values })
  }
}

export async function loadWeeks(db: Database, projectId: string): Promise<RecordedWeek[]> {
  const rows = await db
    .select()
    .from(marketingWeeks)
    .where(eq(marketingWeeks.projectId, projectId))
    .orderBy(asc(marketingWeeks.week))
  return rows.map(({ week, signups, published, visits, searchClicks }) => ({
    week,
    signups,
    published,
    visits,
    searchClicks,
  }))
}

/**
 * Fits the model again on the recorded history and keeps the result, or removes the kept one when
 * the history no longer carries a fit. Returns whether a model was kept.
 */
export async function refitModel(db: Database, projectId: string): Promise<boolean> {
  const weeks = modelWeeks(await loadWeeks(db, projectId))
  if (!readiness(weeks).ready) {
    await db.delete(marketingModels).where(eq(marketingModels.projectId, projectId))
    return false
  }
  const values = { projectId, weeks: weeks.length, result: fitMmm(weeks), fittedAt: new Date() }
  await db
    .insert(marketingModels)
    .values(values)
    .onConflictDoUpdate({ target: marketingModels.projectId, set: values })
  return true
}

/** `GET /api/projects/:id/mmm`: what the history allows, and the kept model when it allows one. */
export async function marketingMixView(db: Database, projectId: string): Promise<MmmView> {
  const weeks = modelWeeks(await loadWeeks(db, projectId))
  const ready = readiness(weeks)
  if (!ready.ready) return { readiness: ready, result: null }
  const [model] = await db
    .select({ result: marketingModels.result })
    .from(marketingModels)
    .where(eq(marketingModels.projectId, projectId))
  return { readiness: ready, result: model?.result ?? null }
}
