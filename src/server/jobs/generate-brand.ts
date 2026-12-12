import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runGenerateBrand } from '../automations/tasks'
import { getDb } from '../db'

/**
 * Generates a project's brand kit from its site. Queued by the Brand page, the chat and the first
 * strategy documents run. One attempt: a refused draft was already retried once inside the run,
 * and a second model run would only cost more, so the failure stays in the job log.
 */
export default defineJob('generate-brand', {
  input: z.object({ projectId: z.uuid(), author: z.string().max(120).optional() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runGenerateBrand(input.projectId, { db: getDb(), signal, extendLease }, input.author)
  },
})
