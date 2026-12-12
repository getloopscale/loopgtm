import { defineJob } from 'loopzero/server/jobs'
import { deliverQueued, DeliveryRouter } from 'loopzero-gateway'
import { SlackWorkspaceAdapter } from 'loopzero-gateway-slack/workspace'
import { z } from 'zod'

import {
  ROUTINE_DELIVERY_JOB,
  RoutineDeliveryError,
  slackPersonaSchema,
  slackTargetOf,
} from '../bots/routine-delivery'
import { getDb } from '../db'
import { findWorkspace, readBotToken, slackTokenStore } from '../slack/workspaces'
import { sharedTransport } from '../telegram/transport'

/** The part of a queued message this job reads to pick the platform; the outbox reads the rest. */
const queuedMessage = z
  .object({
    platform: z.enum(['slack', 'telegram']),
    channel: z.object({ id: z.string() }).loose(),
  })
  .loose()

/** What a Slack message of blocks needs besides its blocks. */
const slackQueued = z.object({
  text: z.string(),
  channel: z.object({ topicId: z.string().optional() }).loose(),
})

/**
 * Sends one message a routine queued in the gateway's outbox. A network failure or a rate limit is
 * retried, after the wait the platform asked for; a refusal (a channel the app left, a removed
 * workspace) fails at once. Slack messages carry their workspace in the channel id, whose token is
 * read for each send, so a workspace disconnected in Setup stops receiving at once.
 */
export default defineJob(ROUTINE_DELIVERY_JOB, {
  input: queuedMessage,
  maxAttempts: 5,
  async handler({ input, signal }) {
    const router = new DeliveryRouter()
    let message: unknown = input
    if (input.platform === 'slack') {
      const { teamId, channelId } = slackTargetOf(input.channel.id)
      const workspace = await findWorkspace(getDb(), teamId)
      const token = await readBotToken(slackTokenStore(), teamId)
      if (!workspace || !token) {
        throw new RoutineDeliveryError(`Slack workspace ${teamId} is not connected any more`)
      }
      router.register(
        new SlackWorkspaceAdapter({ botToken: token, botUserId: workspace.botUserId }),
      )
      const blocks = z.array(z.object({ type: z.string() }).loose()).safeParse(input.slackBlocks)
      const persona = slackPersonaSchema.safeParse(input.slackMrkdwn)
      const withBlocks = blocks.success && blocks.data.length > 0
      if (withBlocks || persona.success) {
        // The pieces of an answer (images Slack fetches from their signed addresses), or text in
        // Slack's own mrkdwn under a bot's name and face. The adapter posts plain text and buttons
        // only, so these go through the Web API with the same target.
        const queued = slackQueued.parse(input)
        const as = persona.success ? persona.data : {}
        const { WebClient } = await import('@slack/web-api')
        await new WebClient(token).chat.postMessage({
          channel: channelId,
          ...(queued.channel.topicId ? { thread_ts: queued.channel.topicId } : {}),
          text: queued.text,
          ...(withBlocks ? { blocks: blocks.data } : {}),
          ...(as.username ? { username: as.username } : {}),
          ...(as.iconUrl ? { icon_url: as.iconUrl } : {}),
        })
        return
      }
      message = { ...input, channel: { ...input.channel, id: channelId } }
    } else {
      const transport = sharedTransport()
      await transport.me()
      router.register(transport.adapter)
    }
    await deliverQueued(router, message, { minIntervalMs: 1000, signal })
  },
})
