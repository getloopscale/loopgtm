import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { refitModel } from '../mmm/history'
import { recordHistory } from '../mmm/record'

/**
 * Records the last complete weeks of a project's marketing history and refits the marketing mix
 * model on it. Queued every Monday and from the analytics page.
 */
export default defineJob('fit-marketing-mix', {
  input: z.object({ projectId: z.uuid() }),
  maxAttempts: 2,
  async handler({ input }) {
    const db = getDb()
    await recordHistory(db, input.projectId, new Date().toISOString().slice(0, 10))
    await refitModel(db, input.projectId)
  },
})
