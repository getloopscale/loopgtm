import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runAutomation } from '../automations/store'
import { getDb } from '../db'

/** Runs one scheduled automation run. One attempt: the run records its own failure. */
export default defineJob('run-automation', {
  input: z.object({ runId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runAutomation(getDb(), input.runId, { signal, extendLease })
  },
})
