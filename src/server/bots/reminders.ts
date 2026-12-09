import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { answerUrl } from '../analysis/delivery'
import type { Database } from '../db'
import { publicOrigin } from '../oauth-state'
import { askBotForReply, type BotChannel, type BotRun } from './conversation'
import { deliveryRequests, type RoutineDestination, type RoutineOutbox } from './routine-delivery'
import { routineOutbox } from './routine-outbox'

/** The job that runs a reminder when its time comes. */
export const REMINDER_JOB = 'bot-reminder'

/** How far ahead a reminder may be set: past that, it belongs in a routine or a plan. */
export const REMINDER_DAYS_MAX = 90

const ABOUT_MAX = 500

/** Where a reminder was set: the bot, and the conversation it speaks in when its time comes. */
export type ReminderPlace = {
  projectId: string
  handle: string
  /** Only the channels where people talk to the bot; a routine or a hand-off sets no reminder. */
  channel: Extract<BotChannel, 'app' | 'telegram' | 'group'>
  /** The group thread the conversation is in, or null for the owner's own conversation. */
  chatKey: string | null
}

export const reminderInputSchema = z.object({
  projectId: z.uuid(),
  handle: z.string().min(1).max(24),
  channel: z.enum(['app', 'telegram', 'group']),
  chatKey: z.string().min(1).nullable(),
  about: z.string().min(1).max(ABOUT_MAX),
  setAt: z.iso.datetime(),
})

export type ReminderInput = z.infer<typeof reminderInputSchema>

/** Raised when a reminder cannot be set for the time asked. */
export class ReminderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReminderError'
  }
}

/** The part of the job queue a reminder uses. */
export type ReminderQueue = (job: {
  name: string
  runAt: Date
  input: ReminderInput
}) => Promise<unknown>

/**
 * The tool a bot sets a reminder for itself with ("I will come back to this in 2 days"). The
 * reminder is a job for that time; when it runs, the bot follows it up in this same conversation.
 */
export function reminderTool(
  place: ReminderPlace,
  deps: { enqueue: ReminderQueue; now?: () => Date },
) {
  const now = deps.now ?? (() => new Date())
  return tool('remind_me')
    .describe(
      `Set a reminder for yourself to come back to something later in this same conversation: when the time comes, you get the note and answer here. Use it when you say you will check, follow up or come back to something. It is now ${now().toISOString()}; give the time as an ISO date and time with its offset, at most ${REMINDER_DAYS_MAX} days ahead.`,
    )
    .input(
      z.object({
        at: z.iso
          .datetime({ offset: true })
          .describe('When to come back, such as 2026-12-11T09:00:00-03:00.'),
        about: z
          .string()
          .min(1)
          .max(ABOUT_MAX)
          .describe('What to do then, written for yourself, with what you need to know.'),
      }),
    )
    .execute(async ({ at, about }) => {
      const when = new Date(at)
      const from = now()
      if (when.getTime() <= from.getTime()) {
        throw new ReminderError(`${at} has passed; it is now ${from.toISOString()}`)
      }
      if (when.getTime() - from.getTime() > REMINDER_DAYS_MAX * 86_400_000) {
        throw new ReminderError(`A reminder is set at most ${REMINDER_DAYS_MAX} days ahead`)
      }
      await deps.enqueue({
        name: REMINDER_JOB,
        runAt: when,
        input: { ...place, about, setAt: from.toISOString() },
      })
      return `Reminder set for ${when.toISOString()}. Tell the owner when you will come back to it.`
    })
    .build()
}

/**
 * Where the bot speaks when a reminder comes: the Telegram group or topic, or the Slack thread, of
 * the conversation it was set in; the owner's private Telegram chat; or nowhere outside the app,
 * which shows the owner's conversation.
 */
export function destinationOfPlace(
  place: Pick<ReminderPlace, 'channel' | 'chatKey'>,
  ownerChatId: number | null,
): RoutineDestination | null {
  if (place.chatKey) {
    const parts = place.chatKey.split(':')
    if (parts[0] === 'telegram' && parts[1]) {
      const chatId = Number(parts[1])
      const topicId = parts[2] ? Number(parts[2]) : undefined
      return topicId === undefined
        ? { platform: 'telegram', chatId }
        : { platform: 'telegram', chatId, topicId }
    }
    if (parts[0] === 'slack' && parts[1] && parts[2]) {
      return parts[3]
        ? { platform: 'slack', teamId: parts[1], channelId: parts[2], threadTs: parts[3] }
        : { platform: 'slack', teamId: parts[1], channelId: parts[2] }
    }
    throw new ReminderError(
      `A reminder was set in a conversation no channel reaches: ${place.chatKey}`,
    )
  }
  if (place.channel === 'telegram') {
    if (ownerChatId === null) throw new ReminderError('TELEGRAM_OWNER_ID is not set')
    return { platform: 'telegram', chatId: ownerChatId }
  }
  return null
}

/** The message a bot gets when its reminder comes. */
export function reminderMessage(input: Pick<ReminderInput, 'about' | 'setAt'>): string {
  return `A reminder you set on ${input.setAt} has come: ${input.about}\nDo it now and tell the conversation what you found.`
}

/**
 * Runs a reminder: the bot gets the note in the conversation it was set in, answers there, and the
 * answer goes out to that chat through the outbox, keyed by the reminder so it is sent once.
 */
export async function runReminder(
  db: Database,
  input: ReminderInput,
  opts: {
    ownerChatId: number | null
    run?: BotRun
    outbox?: RoutineOutbox
    signal?: AbortSignal
  },
) {
  const destination = destinationOfPlace(input, opts.ownerChatId)
  const asked = await askBotForReply(db, input.projectId, input.handle, reminderMessage(input), {
    channel: input.channel,
    ...(input.chatKey ? { chat: { key: input.chatKey, author: 'Reminder' } } : {}),
    run: opts.run,
    signal: opts.signal,
  })
  if (!destination) return
  const requests = await deliveryRequests({
    destination,
    botName: asked.bot.name,
    text: asked.reply,
    link: answerUrl(publicOrigin(process.env), input.projectId, asked.replyId),
    pieces: [],
    png: async () => Buffer.alloc(0),
  })
  const send = opts.outbox ?? routineOutbox()
  for (const [part, request] of requests.entries()) {
    await send.send(request, { key: `${reminderKey(input)}:${part}` })
  }
}

/** The key of one reminder: the bot, the conversation and the moment it was set. */
export function reminderKey(
  input: Pick<ReminderInput, 'projectId' | 'handle' | 'chatKey' | 'setAt'>,
) {
  return `reminder:${input.projectId}:${input.handle}:${input.chatKey ?? 'own'}:${input.setAt}`
}
