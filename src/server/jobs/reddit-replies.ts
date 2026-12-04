import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runCommunity } from '../reddit/community'

/** Finds Reddit threads on the strategy topics and drafts replies for approval. */
export default defineJob('reddit-replies', {
  input: z.object({ projectId: z.uuid() }),
  // A second attempt would queue the replies twice.
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runCommunity(input.projectId, { db: getDb(), signal, extendLease })
  },
})
