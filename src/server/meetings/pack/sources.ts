import type { MetricResult } from '../../../shared/analysis'
import type { OverviewView } from '../../../shared/panel'
import { runMetric, type AnalysisSources, type MetricQuery } from '../../analysis/catalog'
import { projectSources } from '../../analysis/sources'
import { getDb } from '../../db'
import { buildOverview } from '../../overview/build'
import { overviewDeps } from '../../overview/deps'
import { readCardCounts } from '../../overview/read'
import { calendarItems } from '../../queue/store'
import { overviewResult } from './overview'
import { QUEUE_DAYS_AHEAD, queueResult, type QueueSnapshot } from './queue'

/**
 * How one result of a pack is read, and read again later to follow a target: a catalog metric, or
 * one of the results the meeting builds itself from the overview or the queue.
 */
export type PackOrigin =
  { kind: 'metric'; query: MetricQuery } | { kind: 'overview' } | { kind: 'queue' }

/** Where a pack reads one project's numbers. Production reads Postgres and the APIs. */
export type PackDeps = {
  /** `YYYY-MM-DD`, UTC. */
  today: () => string
  metrics: AnalysisSources
  overview: () => Promise<OverviewView>
  queue: () => Promise<QueueSnapshot>
}

/** The name a source goes by in `pack_missing` and in an agenda's `maxAgeDays`. */
export function sourceName(origin: PackOrigin): string {
  return origin.kind === 'metric' ? origin.query.metric : origin.kind
}

/** Reads one result of a pack. Throws `MetricUnavailableError` when its data is not there. */
export async function rebuild(origin: PackOrigin, deps: PackDeps): Promise<MetricResult> {
  switch (origin.kind) {
    case 'metric':
      return runMetric(deps.metrics, origin.query)
    case 'overview':
      return overviewResult(await deps.overview())
    case 'queue':
      return queueResult(await deps.queue())
  }
}

const DAY_MS = 86_400_000

/** Where a pack reads one project's numbers in production. */
export function packDeps(projectId: string): PackDeps {
  const today = () => new Date().toISOString().slice(0, 10)
  return {
    today,
    metrics: projectSources(projectId),
    overview: () => buildOverview(projectId, overviewDeps()),
    queue: async () => {
      const db = getDb()
      const now = new Date()
      const [counts, scheduled] = await Promise.all([
        readCardCounts(db, projectId),
        calendarItems(db, now, new Date(now.getTime() + QUEUE_DAYS_AHEAD * DAY_MS)),
      ])
      return {
        today: today(),
        ...counts,
        scheduled: scheduled.filter(
          (item) => item.projectId === projectId && item.status !== 'published',
        ),
      }
    },
  }
}
