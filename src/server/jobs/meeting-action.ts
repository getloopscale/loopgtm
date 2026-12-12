import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runMeetingAction } from '../meetings/publisher'

/**
 * Hands an approved meeting action to its owner bot. One attempt: the bot may have queued cards
 * before a failure, and a second run would queue them again.
 */
export default defineJob('meeting-action', {
  input: z.object({ actionId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal }) {
    await runMeetingAction(getDb(), input.actionId, { signal })
  },
})
