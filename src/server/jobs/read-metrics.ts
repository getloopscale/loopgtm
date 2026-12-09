import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { readXMetrics } from '../social/metrics'

/** Reads today's metrics of the recent published posts. Queued daily by `metrics-daily`. */
export default defineJob('read-metrics', {
  input: z.object({ day: z.string() }),
  maxAttempts: 1,
  async handler() {
    const result = await readXMetrics(getDb())
    console.log(JSON.stringify({ level: 'info', msg: 'metrics.read', result }))
  },
})
