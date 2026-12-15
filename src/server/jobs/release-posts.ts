import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runReleasePosts } from '../github/releases'

/** Writes posts about the new releases of the project's repositories into the approval queue. */
export default defineJob('release-posts', {
  input: z.object({ projectId: z.uuid() }),
  // A second attempt is safe (a release with cards is not written twice), but the run already
  // records what it queued, so one attempt keeps the run list honest.
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runReleasePosts(input.projectId, { db: getDb(), signal, extendLease })
  },
})
