import { handleChannelWebhook } from 'loopzero/server/agent'
import { slack, slackChallenge } from 'loopzero/server/webhook'
import { readSlackEvent } from 'loopzero-gateway-slack/workspace'
import { z } from 'zod'

/** One message for the team, as the `slack-reply` job takes it. */
export const slackMessageSchema = z.object({
  /** Slack's id of the delivery, which a retry of the same delivery repeats. */
  eventId: z.string().min(1),
  teamId: z.string().min(1),
  /** The app's bot user in that workspace. */
  botUserId: z.string().min(1),
  channelId: z.string().min(1),
  /** `dm` for a direct message to the app; anything else is a channel. */
  channelType: z.string(),
  userId: z.string().min(1),
  /** The message's own timestamp, which is its id. */
  ts: z.string().min(1),
  /** The thread it was said in, when it is a reply in one. */
  threadTs: z.string().min(1).nullable(),
  text: z.string(),
})

export type SlackMessage = z.infer<typeof slackMessageSchema>

const envelopeSchema = z.object({
  event_id: z.string().min(1),
  team_id: z.string().min(1),
  /** The installation the delivery is for; its user is the app's bot in that workspace. */
  authorizations: z.array(z.object({ user_id: z.string().min(1) })).min(1),
})

/**
 * Reads one Events API delivery: a person's message the team should see (a mention of the app, a
 * reply in a thread, a direct message), or null for anything else. Never throws, since a throw would
 * turn Slack's acknowledgement into a 500 and make it deliver again.
 */
export function readSlackMessage(payload: unknown): SlackMessage | null {
  const envelope = envelopeSchema.safeParse(payload)
  if (!envelope.success) return null
  const botUserId = envelope.data.authorizations[0]?.user_id ?? ''
  const event = readSlackEvent(payload, botUserId)
  if (!event) return null
  return {
    eventId: envelope.data.event_id,
    teamId: event.slack.teamId ?? envelope.data.team_id,
    botUserId,
    channelId: event.slack.channelId,
    channelType: event.channel.type,
    userId: event.slack.userId,
    ts: event.slack.ts,
    threadTs: event.slack.threadTs ?? null,
    text: event.text,
  }
}

/**
 * Slack's delivery of the workspaces that added the app. LoopZero checks the signing secret and
 * answers the `url_verification` check; a message for the team is stored for the `slack-reply` job
 * before Slack gets its 200, so a restart right after cannot lose it. A message that cannot be
 * stored answers 503, and Slack delivers it again.
 */
export async function slackWebhook(
  request: Request,
  deps: { signingSecret: string | undefined; enqueue: (message: SlackMessage) => Promise<unknown> },
): Promise<Response> {
  if (!deps.signingSecret) {
    return Response.json(
      { error: 'not_configured', message: 'SLACK_SIGNING_SECRET is not set' },
      { status: 503 },
    )
  }
  let unstored: { eventId: string; error: unknown } | undefined
  const response = await handleChannelWebhook(
    request,
    { agent: 'chat', platform: 'slack' },
    {
      validators: { slack: slack({ signingSecret: deps.signingSecret }) },
      challenge: { slack: slackChallenge() },
      onMessage: async ({ payload }) => {
        const message = readSlackMessage(payload)
        if (!message) return
        try {
          await deps.enqueue(message)
        } catch (error) {
          unstored = { eventId: message.eventId, error }
        }
      },
    },
  )
  if (unstored === undefined) return response
  const reason = unstored.error instanceof Error ? unstored.error.message : String(unstored.error)
  console.error(
    `slack: event ${unstored.eventId} could not be stored, Slack will deliver it again: ${reason}`,
  )
  return Response.json({ error: 'not_stored', message: reason }, { status: 503 })
}
