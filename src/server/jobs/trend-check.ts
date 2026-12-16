import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runTrendCheck } from '../trends/brief'

/** Reads what is spreading this week in the project's field and keeps the brief for promo videos. */
export default defineJob('trend-check', {
  input: z.object({ projectId: z.uuid() }),
  // One X search per run costs money, so a failed run is not repeated on its own.
  maxAttempts: 1,
  async handler({ input, signal }) {
    await runTrendCheck(getDb(), input.projectId, { signal })
  },
})
