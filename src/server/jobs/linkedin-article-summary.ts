import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { queueArticleSummary } from '../social/article-summary'

/** Writes the LinkedIn post that sums up a blog article just published, for the owner to approve. */
export default defineJob('linkedin-article-summary', {
  input: z.object({ articleId: z.uuid() }),
  // The summary is checked for before it is written, so a second attempt never queues it twice.
  maxAttempts: 2,
  async handler({ input, signal }) {
    await queueArticleSummary(getDb(), input.articleId, 'linkedin', { signal })
  },
})
