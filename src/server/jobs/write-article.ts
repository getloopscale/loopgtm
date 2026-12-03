import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runWriteArticle } from '../writer/run'

/** Writes one queued article and puts it in the approval queue. One attempt: it calls the model. */
export default defineJob('write-article', {
  input: z.object({ articleId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runWriteArticle(input.articleId, { db: getDb(), signal, extendLease })
  },
})
