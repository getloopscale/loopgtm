import type { DeliveryRequest } from 'loopzero-gateway'
import { z } from 'zod'

import type { SlackBlock } from '../analysis/delivery'

/**
 * Where a routine sends its answer besides the panel: a channel of a Slack workspace, or a
 * Telegram group, in one of its topics when the group has them.
 */
export const routineDestinationSchema = z.discriminatedUnion('platform', [
  z.object({
    platform: z.literal('slack'),
    teamId: z.string().trim().min(1).max(40),
    channelId: z.string().trim().min(1).max(40),
    /** A thread of the channel to answer in, such as the one a conversation started. */
    threadTs: z.string().trim().min(1).max(40).optional(),
  }),
  z.object({
    platform: z.literal('telegram'),
    chatId: z.number().int(),
    topicId: z.number().int().positive().optional(),
  }),
])

export type RoutineDestination = z.infer<typeof routineDestinationSchema>

/** At most this many places per routine: a report goes to a team, not to a mailing list. */
export const DESTINATIONS_MAX = 5

export const routineDestinationsSchema = z.array(routineDestinationSchema).max(DESTINATIONS_MAX)

/** The job that sends one queued message of a routine, through the gateway's outbox. */
export const ROUTINE_DELIVERY_JOB = 'routine-delivery'

/** What a routine answers when it has nothing new since its last run: nothing is sent. */
export const NOTHING_NEW = 'NOTHING_NEW'

/** Whether the answer is the nothing-new marker alone, so the run sends nothing. */
export function saysNothingNew(text: string): boolean {
  return text.trim().replace(/\.$/, '') === NOTHING_NEW
}

/** How a routine's answer starts when the bot could not do what the routine asks. */
export const NOT_DONE = 'NOT_DONE:'

/** What a run came to: the answer to show, and why it failed when it did not do its job. */
export type RoutineOutcome = { text: string; failure: string | null }

/**
 * Reads what a run came to from the answer and from the cards it left. The cards win over the
 * answer: when the reviewer refused every one, nothing reached the queue, whatever the bot says.
 */
export function routineOutcome(
  answer: string,
  cards: readonly { status: string; skipReason: string | null }[],
): RoutineOutcome {
  const text = answer.trim()
  if (text === '') return { text, failure: 'The bot gave an empty answer' }
  if (text.startsWith(NOT_DONE)) {
    const said = text.slice(NOT_DONE.length).trim()
    return {
      text: said,
      failure: said.split('\n')[0] || 'The bot could not do it and gave no reason',
    }
  }
  if (cards.length > 0 && cards.every((c) => c.status === 'skipped')) {
    const reason = cards.find((c) => c.skipReason)?.skipReason
    return { text, failure: ['No card was queued.', reason].filter(Boolean).join(' ') }
  }
  return { text, failure: null }
}

/** The part of the gateway's outbox a routine uses. */
export type RoutineOutbox = {
  send(req: DeliveryRequest, opts: { key: string }): Promise<unknown>
}

const SLACK_SEPARATOR = '/'

/**
 * The outbox channel of a Slack channel. The job that sends it needs the workspace's token, so the
 * workspace travels in the channel id, which the job splits back with {@link slackTargetOf}.
 */
export function slackDeliveryChannel(teamId: string, channelId: string) {
  return { id: `${teamId}${SLACK_SEPARATOR}${channelId}`, type: 'group' as const }
}

/** Raised when a queued Slack message carries a channel id that names no workspace. */
export class RoutineDeliveryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RoutineDeliveryError'
  }
}

/** The workspace and channel of a queued Slack message. */
export function slackTargetOf(id: string): { teamId: string; channelId: string } {
  const at = id.indexOf(SLACK_SEPARATOR)
  if (at <= 0 || at === id.length - 1) {
    throw new RoutineDeliveryError(`A queued Slack message names no workspace: ${id}`)
  }
  return { teamId: id.slice(0, at), channelId: id.slice(at + 1) }
}

/** Who a Slack message is posted as: a bot's name and face, or the app when neither is given. */
export const slackPersonaSchema = z.object({
  username: z.string().min(1).optional(),
  iconUrl: z.string().min(1).optional(),
})

/**
 * A message of a delivery: what the gateway sends, and for Slack the blocks of the pieces, or
 * `slackMrkdwn` for text already written as Slack mrkdwn, posted under the name and face it gives.
 */
export type RoutineDeliveryRequest = DeliveryRequest & {
  slackBlocks?: readonly SlackBlock[]
  slackMrkdwn?: z.infer<typeof slackPersonaSchema>
}

/** Where a destination's messages go, as the gateway names the channel. */
export function deliveryChannel(destination: RoutineDestination): DeliveryRequest['channel'] {
  if (destination.platform === 'slack') {
    const channel = slackDeliveryChannel(destination.teamId, destination.channelId)
    return destination.threadTs === undefined
      ? channel
      : { ...channel, type: 'thread', topicId: destination.threadTs }
  }
  return destination.topicId === undefined
    ? { id: String(destination.chatId), type: 'group' }
    : { id: String(destination.chatId), type: 'thread', topicId: String(destination.topicId) }
}

/**
 * The messages that carry one answer to one place, in the order they go out: the answer with the
 * bot's name and the link to it in the panel, then each chart and table as an image with its title.
 */
export async function deliveryRequests(input: {
  destination: RoutineDestination
  botName: string
  text: string
  /** Where the panel shows the answer with each number's source. */
  link: string
  pieces: readonly { ref: string; title: string }[]
  png: (ref: string) => Promise<Buffer>
  /**
   * The pieces as Slack blocks, each chart an image Slack fetches from its signed address. Slack
   * gets these instead of the images, since the app has no scope to upload files.
   */
  slackBlocks?: readonly SlackBlock[]
}): Promise<RoutineDeliveryRequest[]> {
  const target = {
    platform: input.destination.platform,
    channel: deliveryChannel(input.destination),
  }
  const requests: RoutineDeliveryRequest[] = [
    {
      ...target,
      text: `*${input.botName}*\n\n${input.text}\n\n${input.link}`,
      format: 'markdown',
    },
  ]
  if (input.destination.platform === 'slack') {
    if (input.pieces.length > 0 && input.slackBlocks && input.slackBlocks.length > 0) {
      requests.push({
        ...target,
        text: input.pieces.map((p) => p.title).join(', '),
        slackBlocks: input.slackBlocks,
      })
    }
    return requests
  }
  for (const piece of input.pieces) {
    requests.push({
      ...target,
      text: piece.title,
      attachments: [
        {
          kind: 'image',
          mediaType: 'image/png',
          data: new Uint8Array(await input.png(piece.ref)),
          filename: `${piece.ref}.png`,
        },
      ],
    })
  }
  return requests
}
