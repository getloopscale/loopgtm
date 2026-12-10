import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { readGitHubMetrics } from '../github/store'

/** Reads today's numbers of the followed GitHub repositories. Queued daily by `metrics-daily`. */
export default defineJob('read-github', {
  input: z.object({ day: z.string() }),
  maxAttempts: 1,
  async handler() {
    const result = await readGitHubMetrics(getDb())
    console.log(JSON.stringify({ level: 'info', msg: 'github.read', result }))
  },
})
