import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { checkArticleIndex } from '../indexing/articles'
import { postToOwner } from '../slack/owner'

/** Checks an article's pages in Google's index and tells the owner about the missing ones. */
export default defineJob('check-article-index', {
  input: z.object({ articleId: z.uuid() }),
  maxAttempts: 5,
  async handler({ input }) {
    await checkArticleIndex(getDb(), input.articleId, (teamId, text) =>
      postToOwner(teamId, { text }),
    )
  },
})
