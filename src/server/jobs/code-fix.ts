import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runCodeFixJob } from '../codefix/store'
import { getDb } from '../db'

/**
 * Makes one fix on the site's repository and opens its pull request. One attempt: a model step that
 * ends with no answer is retried inside the run, before the pull request is opened (#66).
 */
export default defineJob('code-fix', {
  input: z.object({ fixId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runCodeFixJob(input.fixId, { db: getDb(), signal, extendLease })
  },
})
