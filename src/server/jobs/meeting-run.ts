import { defineJob, NonRetryableError } from 'loopzero/server/jobs'
import { z } from 'zod'

import { routineOutbox } from '../bots/routine-outbox'
import { getDb } from '../db'
import { deliverMeeting, projectSlackDestination } from '../meetings/delivery'
import { MeetingFailure, runMeeting } from '../meetings/engine'
import { slackMirror } from '../meetings/slack-mirror'
import { packDeps } from '../meetings/pack/sources'
import { modelChoices } from '../models/fallback'
import { runForResult } from '../models/run'
import { publicOrigin } from '../oauth-state'
import { SLACK_POSTS_AS_BOTS } from '../slack/install'
import { botAvatarUrl, meetingMirrorDeps } from '../slack/meeting-mirror'
import { slackOwnerIdFrom } from '../team-chat/inbox'
import { ownerIdFrom } from '../telegram/bot'

/**
 * Runs one meeting of bots. Two attempts: a worker that dies mid-meeting is run again from the
 * last stored turn, so no turn is paid for twice. A meeting that fails for a reason of its own (no
 * number to follow, no valid action) is not retried. Its end is told where it was called from;
 * one called from Slack, or going to the owner's Slack, is mirrored in a thread there as it runs.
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
        mirror: slackMirror(getDb(), meetingMirrorDeps()),
        deliver: (meeting) =>
          deliverMeeting(getDb(), meeting, {
            outbox: routineOutbox(),
            ownerChatId: ownerIdFrom(),
            slack: (projectId) => projectSlackDestination(getDb(), projectId, slackOwnerIdFrom()),
            origin: publicOrigin(process.env),
            log: (line) => console.warn(line),
            slackAs: { customize: SLACK_POSTS_AS_BOTS, avatarUrl: botAvatarUrl },
          }),
      })
    } catch (error) {
      if (error instanceof MeetingFailure) throw new NonRetryableError(error.message)
      throw error
    }
  },
})
