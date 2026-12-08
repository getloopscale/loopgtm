import { route } from 'loopzero/server/define'

import { jobBackend } from '../../db/job-backend'
import { slackWebhook } from '../../slack/webhook'
import { queueSlackMessage } from '../../team-chat/inbox'

/**
 * `POST /api/channels/slack`, the Events API address of the LoopGTM Slack app. Public because Slack
 * cannot sign in or send the CSRF header; the signing secret check in `slackWebhook` is what lets a
 * delivery in. A retried delivery repeats its event id, so it is answered once, even after the answer went out.
 */
export const POST = route()
  .policy('public')
  // Slack sends no browser headers; its signature, not the CSRF gate, authenticates it.
  .csrf(false)
  .handler(async ({ request }) =>
    slackWebhook(request, {
      signingSecret: process.env.SLACK_SIGNING_SECRET,
      enqueue: (message) => queueSlackMessage(jobBackend(), message),
    }),
  )
  .build()
