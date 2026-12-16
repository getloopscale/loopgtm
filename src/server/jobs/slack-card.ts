import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { publicOrigin } from '../oauth-state'
import { deliverSlackCard, slackCardMessage } from '../slack/cards'
import { postToChannel, postToChannelOrOwner, postToOwner } from '../slack/owner'
import { cardAccount } from '../social/accounts'
import { xApiAccount, xOtherAccounts } from '../social/x'
import { slackOwnerIdFrom } from '../team-chat/inbox'

/**
 * Sends one social card to the owner in Slack, signed by the project's lead bot, with Publish,
 * Skip and Adjust; or, with `reminder`, nudges the owner under that message because the card still
 * waits. A post goes to the workspace's publishing channel when it has one. The card is marked only
 * after Slack took it, so a failed attempt leaves it for the next one.
 */
export default defineJob('slack-card', {
  input: z.object({ cardId: z.uuid(), reminder: z.boolean() }),
  maxAttempts: 5,
  async handler({ input }) {
    const ownerId = slackOwnerIdFrom()
    const db = getDb()
    await deliverSlackCard(db, input, async (target, card, sender) => {
      if (target.under) {
        return postToChannel(
          target.teamId,
          target.under.channelId,
          {
            text: `${ownerId ? `<@${ownerId}> ` : ''}still waiting for your Publish or Skip above.`,
          },
          target.under.ts,
        )
      }
      const message = slackCardMessage(card, {
        sender,
        queueUrl: `${publicOrigin(process.env)}/queue`,
        reminder: input.reminder,
        account: await cardAccount(
          db,
          { projectId: target.projectId, agent: card.agent, channel: card.channel },
          xApiAccount,
          xOtherAccounts(),
        ),
        ...(target.channelId && ownerId ? { mention: ownerId } : {}),
      })
      return target.channelId
        ? postToChannelOrOwner(target.teamId, target.channelId, message)
        : postToOwner(target.teamId, message)
    })
  },
})
