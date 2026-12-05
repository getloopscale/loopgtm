import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runNews } from '../news/store'

/** Reads a project's news sources. Queued from the panel; an automation runs the same agent. */
export default defineJob('read-news', {
  input: z.object({ projectId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runNews(input.projectId, { db: getDb(), signal, extendLease })
  },
})
