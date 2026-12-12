import type { Column, MetricResult, Row } from '../../../shared/analysis'
import type { OverviewView } from '../../../shared/panel'
import { seriesStats } from '../../analysis/catalog'
import { rolling, weightedPosition } from '../../overview/diagnosis'

/** The figures a two row result means something with: the latest, the one before and the change. */
const KEPT_STATS = new Set(['last', 'previous', 'change', 'change_pct'])

const sum = (values: readonly (number | null)[]) => values.reduce<number>((a, v) => a + (v ?? 0), 0)

/**
 * The overview's numbers as a pack result: two rows, the 7 days before the last 7 and the last 7
 * complete days, rolling, from the same windows the diagnosis reads. Its figures cite as
 * `q1.last.visits`, `q1.change_pct.visits` and so on. No column adds up: a 14 day total means
 * nothing here.
 */
export function overviewResult(view: OverviewView): MetricResult {
  const days = view.days
  const end = days.length - 1
  const dayWindows = rolling(days, end)
  const notes: string[] = [
    'Two rolling windows: the last 7 complete days and the 7 before them. The catalog results are complete Monday to Sunday weeks, so they can differ.',
  ]
  const missing = (what: string, reason: string) =>
    notes.push(`${what} are not in this result: ${reason}.`)

  const visits = view.visits.state === 'ok' ? rolling(view.visits.value.daily, end) : null
  if (view.visits.state !== 'ok') missing('Visits', view.visits.reason)
  const signups = view.signups.state === 'ok' ? rolling(view.signups.value.daily, end) : null
  if (view.signups.state !== 'ok') missing('Sign ups', view.signups.reason)

  let google: {
    impressions: ReturnType<typeof rolling<number | null>>
    clicks: ReturnType<typeof rolling<number | null>>
    position: ReturnType<typeof rolling<number | null>>
  } | null = null
  if (view.search.state === 'ok') {
    const { impressions, clicks, position } = view.search.value
    // Search Console reports late: its windows end on the last day it reported, as the diagnosis's.
    let last = impressions.length - 1
    while (last >= 0 && impressions[last] === null) last--
    google = {
      impressions: rolling(impressions, last),
      clicks: rolling(clicks, last),
      position: rolling(position, last),
    }
    if (last >= 0 && last < end) {
      notes.push(`Google numbers end on ${days[last]}, the last day Search Console reported.`)
    }
  } else {
    missing('Google impressions, clicks and position', view.search.reason)
  }

  const published = (window: readonly string[]) =>
    sum(
      view.published.days
        .filter((d) => window.includes(d.day))
        .flatMap((d) => d.channels.map((c) => c.count)),
    )

  const row = (period: string, side: 'previous' | 'recent'): Row => {
    const impressions = google ? sum(google.impressions[side]) : null
    const clicks = google ? sum(google.clicks[side]) : null
    return {
      period,
      visits: visits ? sum(visits[side]) : null,
      signups: signups ? sum(signups[side]) : null,
      impressions,
      clicks,
      ctr: impressions && clicks !== null ? clicks / impressions : null,
      position: google
        ? weightedPosition([...google.impressions[side]], [...google.position[side]])
        : null,
      published: published(dayWindows[side]),
    }
  }

  const columns: Column[] = [
    { key: 'period', label: 'period', role: 'dimension', unit: 'text' },
    { key: 'visits', label: 'visits', role: 'measure', unit: 'count' },
    { key: 'signups', label: 'sign ups', role: 'measure', unit: 'count' },
    { key: 'impressions', label: 'Google impressions', role: 'measure', unit: 'count' },
    { key: 'clicks', label: 'Google clicks', role: 'measure', unit: 'count' },
    { key: 'ctr', label: 'Google click rate', role: 'measure', unit: 'ratio' },
    {
      key: 'position',
      label: 'average Google position',
      role: 'measure',
      unit: 'position',
      lowerIsBetter: true,
    },
    { key: 'published', label: 'items published', role: 'measure', unit: 'count' },
  ]
  const rows = [row('previous 7 days', 'previous'), row('last 7 days', 'recent')]
  return {
    metric: 'overview',
    title: 'The last 7 days against the 7 before',
    definition:
      'Rolling windows of complete days, UTC. Click rate is clicks divided by impressions; position is weighted by impressions, 1 is the top.',
    source: 'the Overview (Cloudflare Web Analytics, Google Search Console and the approval queue)',
    from: dayWindows.previous[0] ?? days[0] ?? '',
    to: days[end] ?? '',
    columns,
    rows,
    stats: seriesStats(columns, rows).filter((s) => KEPT_STATS.has(s.key)),
    notes,
  }
}
