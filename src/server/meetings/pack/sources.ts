import type { MetricQuery } from '../../analysis/catalog'

/**
 * How one result of a pack is read, and read again later to follow a target: a catalog metric, or
 * one of the results the meeting builds itself from the overview or the queue.
 */
export type PackOrigin =
  { kind: 'metric'; query: MetricQuery } | { kind: 'overview' } | { kind: 'queue' }
