import type { Column, MetricResult, Row, Stat } from '../../../shared/analysis'

/** The approval queue of one project now, and what is scheduled to go out in the next 7 days. */
export type QueueSnapshot = {
  /** `YYYY-MM-DD`, UTC. */
  today: string
  waiting: number
  failed: number
  scheduled: readonly { channel: string }[]
}

/** The days ahead the queue result counts. */
export const QUEUE_DAYS_AHEAD = 7

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/**
 * The queue as a pack result: one row, now. Its figures cite as `q7.now.waiting`, `q7.now.failed`
 * and `q7.now.scheduled_x`, one per channel with something scheduled.
 */
export function queueResult(snapshot: QueueSnapshot): MetricResult {
  const byChannel = new Map<string, number>()
  for (const s of snapshot.scheduled) byChannel.set(s.channel, (byChannel.get(s.channel) ?? 0) + 1)
  const channels = [...byChannel.keys()].sort()
  const columns: Column[] = [
    { key: 'moment', label: 'moment', role: 'dimension', unit: 'text' },
    { key: 'waiting', label: 'cards waiting for the owner', role: 'measure', unit: 'count' },
    {
      key: 'failed',
      label: 'cards whose publishing failed',
      role: 'measure',
      unit: 'count',
      lowerIsBetter: true,
    },
    {
      key: 'scheduled',
      label: `items scheduled in the next ${QUEUE_DAYS_AHEAD} days`,
      role: 'measure',
      unit: 'count',
    },
    ...channels.map((channel): Column => ({
      key: `scheduled_${channel.replace(/[^a-z0-9_]/g, '_')}`,
      label: `items scheduled on ${channel} in the next ${QUEUE_DAYS_AHEAD} days`,
      role: 'measure',
      unit: 'count',
    })),
  ]
  const row: Row = { moment: 'now', waiting: snapshot.waiting, failed: snapshot.failed }
  row.scheduled = snapshot.scheduled.length
  channels.forEach((channel, i) => {
    row[columns[4 + i]!.key] = byChannel.get(channel) ?? 0
  })
  const stats: Stat[] = columns
    .filter((c) => c.role === 'measure')
    .map((c) => ({
      key: 'now',
      column: c.key,
      label: c.label,
      value: Number(row[c.key] ?? 0),
      unit: c.unit,
      signed: false,
    }))
  return {
    metric: 'queue',
    title: 'The approval queue now',
    definition: `Waiting cards include the ones to check after a publish. Scheduled items are cards approved for the next ${QUEUE_DAYS_AHEAD} days.`,
    source: 'the approval queue and the calendar',
    from: snapshot.today,
    to: addDays(snapshot.today, QUEUE_DAYS_AHEAD),
    columns,
    rows: [row],
    stats,
    notes: [],
  }
}
