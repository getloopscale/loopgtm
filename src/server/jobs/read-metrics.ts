import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { defaultBrowserService } from '../browser/service'
import { getDb } from '../db'
import { readLinkedinPageMetrics } from '../social/linkedin-metrics'
import { readXMetrics } from '../social/metrics'

/**
 * Reads today's metrics of the recent published posts: X through its API, LinkedIn pages from the
 * bots' browser. One failing does not keep the other from running; the job fails after both.
 * Queued daily by `metrics-daily`.
 */
export default defineJob('read-metrics', {
  input: z.object({ day: z.string() }),
  maxAttempts: 1,
  async handler() {
    const db = getDb()
    const runs = await Promise.allSettled([
      readXMetrics(db),
      readLinkedinPageMetrics(db, { service: defaultBrowserService() }),
    ])
    const [x, linkedin] = runs
    for (const [channel, run] of [
      ['x', x],
      ['linkedin', linkedin],
    ] as const) {
      if (run.status === 'fulfilled') {
        console.log(
          JSON.stringify({ level: 'info', msg: 'metrics.read', channel, result: run.value }),
        )
      }
    }
    const failed = runs.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []))
    if (failed.length === 1) throw failed[0]
    if (failed.length > 1)
      throw new AggregateError(failed, 'Reading the X and LinkedIn metrics failed')
  },
})
