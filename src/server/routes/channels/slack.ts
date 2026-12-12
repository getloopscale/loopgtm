import { route } from 'loopzero/server/define'

import { jobBackend } from '../../db/job-backend'
import { slackMeetingReply } from '../../slack/meeting-reply'
import { slackWebhook } from '../../slack/webhook'
import { queueSlackMessage } from '../../team-chat/inbox'

/**
 * `POST /api/channels/slack`, the Events API address of the LoopGTM Slack app. Public because Slack
 * cannot sign in or send the CSRF header; the signing secret check in `slackWebhook` is what lets a
 * delivery in. A retried delivery repeats its event id, so it is answered once, even after the answer went out.
 *
 * A reply in the thread of a running meeting goes to the meeting here, not through the queue: the
 * job worker is busy with the meeting itself until it ends, and the owner's reply must reach it
 * while it runs. Anything else is queued for the team as before.
 */
export const POST = route()
  .policy('public')
  // Slack sends no browser headers; its signature, not the CSRF gate, authenticates it.
  .csrf(false)
  .handler(async ({ request }) =>
    slackWebhook(request, {
      signingSecret: process.env.SLACK_SIGNING_SECRET,
      enqueue: async (message) => {
        if ((await slackMeetingReply(message)) === 'meeting') return
        await queueSlackMessage(jobBackend(), message)
      },
    }),
  )
  .build()
