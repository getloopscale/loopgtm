import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { publicOrigin } from '../oauth-state'
import { deliverSlackCard, slackCardMessage } from '../slack/cards'
import { postToOwner } from '../slack/owner'

/**
 * Sends one social card to the owner in Slack, signed by the project's lead bot, with Publish,
 * Skip and Adjust; or, with `reminder`, sends it once more because it still waits. The card is
 * marked only after Slack took it, so a failed attempt leaves it for the next one.
 */
export default defineJob('slack-card', {
  input: z.object({ cardId: z.uuid(), reminder: z.boolean() }),
  maxAttempts: 5,
  async handler({ input }) {
    await deliverSlackCard(getDb(), input, async (target, card, sender) => {
      await postToOwner(
        target.teamId,
        slackCardMessage(card, {
          sender,
          queueUrl: `${publicOrigin(process.env)}/queue`,
          reminder: input.reminder,
        }),
      )
    })
  },
})
