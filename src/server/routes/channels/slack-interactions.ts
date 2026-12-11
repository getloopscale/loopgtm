import { route } from 'loopzero/server/define'

import { jobBackend } from '../../db/job-backend'
import { replaceSlackMessage, slackInteraction } from '../../slack/approval-press'
import { slackOwnerIdFrom } from '../../team-chat/inbox'

/**
 * `POST /api/channels/slack-interactions`, the Interactivity address of the LoopGTM Slack app,
 * where Slack posts a button pressed under the app's messages. Public because Slack cannot sign in
 * or send the CSRF header; the signing secret check is what lets a press in.
 */
export const POST = route()
  .policy('public')
  // Slack sends no browser headers; its signature, not the CSRF gate, authenticates it.
  .csrf(false)
  .handler(async ({ request }) =>
    slackInteraction(request, {
      signingSecret: process.env.SLACK_SIGNING_SECRET,
      ownerId: slackOwnerIdFrom(),
      enqueue: (job) => jobBackend().enqueue(job),
      enqueueCardPress: (job) => jobBackend().enqueue(job),
      replaceMessage: replaceSlackMessage,
    }),
  )
  .build()
