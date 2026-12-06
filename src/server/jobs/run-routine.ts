import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runRoutine } from '../bots/routine-run'
import { getDb } from '../db'

/** Runs one routine run of a bot. One attempt: the run records its own failure. */
export default defineJob('run-routine', {
  input: z.object({ runId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal }) {
    await runRoutine(getDb(), input.runId, { signal })
  },
})
