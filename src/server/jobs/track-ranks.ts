import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { trackRanks } from '../ranks/store'

/** Records the Google position of a project's tracked keywords. Queued daily and by the chat. */
export default defineJob('track-ranks', {
  input: z.object({ projectId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input }) {
    await trackRanks(getDb(), input.projectId)
  },
})
