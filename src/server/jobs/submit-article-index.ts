import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { submitArticleIndex } from '../indexing/articles'

/** Tells Google the site's sitemap changed once a published article is online. */
export default defineJob('submit-article-index', {
  input: z.object({ articleId: z.uuid() }),
  maxAttempts: 5,
  async handler({ input }) {
    await submitArticleIndex(getDb(), input.articleId)
  },
})
