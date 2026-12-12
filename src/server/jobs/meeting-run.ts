import { defineJob, NonRetryableError } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { MeetingFailure, runMeeting } from '../meetings/engine'
import { packDeps } from '../meetings/pack/sources'
import { modelChoices } from '../models/fallback'
import { runForResult } from '../models/run'
import { publicOrigin } from '../oauth-state'

/**
 * Runs one meeting of bots. Two attempts: a worker that dies mid-meeting is run again from the
 * last stored turn, so no turn is paid for twice. A meeting that fails for a reason of its own (no
 * number to follow, no valid action) is not retried.
 */
export default defineJob('meeting-run', {
  input: z.object({ meetingId: z.uuid(), projectId: z.uuid() }),
  maxAttempts: 2,
  maxRunSeconds: 900,
  async handler({ input, signal, attempt }) {
    try {
      await runMeeting(getDb(), input.meetingId, {
        run: runForResult,
        pack: packDeps(input.projectId),
        signal,
        finalAttempt: attempt >= 2,
        // Meetings run on the reserve model when the main one is out of quota.
        choices: modelChoices(),
        origin: publicOrigin(process.env),
      })
    } catch (error) {
      if (error instanceof MeetingFailure) throw new NonRetryableError(error.message)
      throw error
    }
  },
})
