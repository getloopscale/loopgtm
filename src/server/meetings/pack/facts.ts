import type { MetricResult, Row, Unit } from '../../../shared/analysis'
import type { PackOrigin } from './sources'

/** One citable number of a pack, under the token body a bot writes: `q1.last.visits`. */
export type PackFact = {
  id: string
  ref: string
  at: string
  column: string
  label: string
  value: number
  unit: Unit | 'percent'
  signed: boolean
  lowerIsBetter: boolean
  periodFrom: string
  periodTo: string
  source: string
  readAt: Date
  stale: boolean
  trackable: boolean
}

/** One result of a pack: its ref, how it is read again, what it held and when. */
export type PackEntry = { ref: string; origin: PackOrigin; result: MetricResult; readAt: Date }

/** Cells of one result a pack makes facts of; a longer result keeps its figures only. */
export const PACK_ROWS_MAX = 20

/**
 * The figures a target can follow, per origin: the latest value of a series, the queue's counts
 * now, and the site's own counts in the AI answers. A total or a change is a figure of a period
 * that has passed; a row is a fixed week; a news story is never a measure of the site.
 */
const TRACKABLE_STATS: Record<PackOrigin['kind'], readonly string[]> = {
  metric: ['last'],
  overview: ['last'],
  queue: ['now'],
  news: [],
  competitors: ['site'],
}

const DAY_MS = 86_400_000
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

/** The days a row covers: its week, its day, or the whole result. */
function rowPeriod(result: MetricResult, row: Row): { from: string; to: string } {
  const dated = result.columns.find((c) => c.role === 'dimension' && c.unit === 'date')
  const value = dated ? row[dated.key] : null
  if (typeof value !== 'string') return { from: result.from, to: result.to }
  return dated?.key === 'week' ? { from: value, to: addDays(value, 6) } : { from: value, to: value }
}

/**
 * Every number of one result as a fact: each figure, then each measure cell of the first
 * `PACK_ROWS_MAX` rows. A result whose own date is older than `maxAgeDays` is stale: its numbers
 * can be cited but never be a baseline.
 */
export function packFacts(
  entry: PackEntry,
  opts: { today: string; maxAgeDays?: number },
): PackFact[] {
  const { ref, origin, result, readAt } = entry
  const age =
    (Date.parse(`${opts.today}T00:00:00Z`) - Date.parse(`${result.to}T00:00:00Z`)) / DAY_MS
  const stale = opts.maxAgeDays !== undefined && age > opts.maxAgeDays
  const lower = (column: string) =>
    result.columns.find((c) => c.key === column)?.lowerIsBetter === true
  const common = { ref, source: result.source, readAt, stale }
  const facts: PackFact[] = result.stats.map((s) => ({
    ...common,
    id: `${ref}.${s.key}.${s.column}`,
    at: s.key,
    column: s.column,
    label: s.label,
    value: s.value,
    unit: s.unit,
    signed: s.signed,
    lowerIsBetter: lower(s.column),
    periodFrom: result.from,
    periodTo: result.to,
    trackable: !stale && TRACKABLE_STATS[origin.kind].includes(s.key),
  }))
  const measures = result.columns.filter((c) => c.role === 'measure')
  const dimensions = result.columns.filter((c) => c.role === 'dimension')
  result.rows.slice(0, PACK_ROWS_MAX).forEach((row, i) => {
    const period = rowPeriod(result, row)
    const where = dimensions
      .map((d) => row[d.key])
      .filter((v) => v !== null && v !== undefined)
      .join(', ')
    for (const c of measures) {
      const value = row[c.key]
      if (typeof value !== 'number' || !Number.isFinite(value)) continue
      facts.push({
        ...common,
        id: `${ref}.${i + 1}.${c.key}`,
        at: String(i + 1),
        column: c.key,
        label: where ? `${c.label}, ${where}` : c.label,
        value,
        unit: c.unit,
        signed: c.key === 'change',
        lowerIsBetter: c.lowerIsBetter === true,
        periodFrom: period.from,
        periodTo: period.to,
        trackable: false,
      })
    }
  })
  return facts
}
