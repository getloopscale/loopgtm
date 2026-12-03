import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runCodeFixJob } from '../codefix/store'
import { getDb } from '../db'

/** Makes one fix on the site's repository and opens its pull request. One attempt: it calls the model. */
export default defineJob('code-fix', {
  input: z.object({ fixId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runCodeFixJob(input.fixId, { db: getDb(), signal, extendLease })
  },
})
