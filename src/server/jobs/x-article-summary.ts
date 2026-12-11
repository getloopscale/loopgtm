import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { queueArticleSummary } from '../social/article-summary'

/** Writes the X thread that sums up a blog article just approved, for the owner to approve. */
export default defineJob('x-article-summary', {
  input: z.object({ articleId: z.uuid() }),
  // The summary is checked for before it is written, so a second attempt never queues it twice.
  maxAttempts: 2,
  async handler({ input, signal }) {
    await queueArticleSummary(getDb(), input.articleId, 'x', { signal })
  },
})
