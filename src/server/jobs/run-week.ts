import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runWeek } from '../week/run'

/** Runs one press of "Run the week". One attempt: each step records its own failure. */
export default defineJob('run-week', {
  input: z.object({ runId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runWeek(getDb(), input.runId, { signal, extendLease })
  },
})
