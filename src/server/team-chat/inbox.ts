import type { JobBackend } from 'loopzero/server/jobs'

import { slackChatKey } from '../slack/team-turn'
import type { SlackMessage } from '../slack/webhook'
import { chatKeyOf } from '../telegram/group-message'
import type { ButtonPress, ChatMigration, TelegramMessage } from '../telegram/updates'

/**
 * The chat inbox: what Slack and Telegram deliver becomes a job before the platform gets its 200.
 *
 * Written through the job backend itself, not the request's queue client, whose jobs are stored
 * only after the response: a deploy in between lost the message. Each job is keyed by the
 * platform's event id, kept for a day after it was answered, so a delivery the platform repeats is
 * not answered twice; and the messages of one conversation share a concurrency key, so they are
 * answered one run at a time, the pending ones together.
 */

/** How long an answered event's id stays taken. Slack and Telegram retry within minutes. */
export const ANSWERED_EVENT_KEEP_SECONDS = 24 * 60 * 60

type Enqueue = Pick<JobBackend, 'enqueue'>

/** Stores one Slack message for the `slack-reply` job. */
export function queueSlackMessage(backend: Enqueue, message: SlackMessage) {
  return backend.enqueue({
    name: 'slack-reply',
    input: message,
    idempotencyKey: `slack-reply:${message.eventId}`,
    keepKeyForSeconds: ANSWERED_EVENT_KEEP_SECONDS,
    concurrencyKey: slackChatKey(message),
    settle: CHAT_SETTLE,
  })
}

/** Stores one Telegram message for the `telegram-reply` job. */
export function queueTelegramMessage(backend: Enqueue, message: TelegramMessage) {
  return backend.enqueue({
    name: 'telegram-reply',
    input: message,
    idempotencyKey: `telegram-reply:${message.updateId}`,
    keepKeyForSeconds: ANSWERED_EVENT_KEEP_SECONDS,
    concurrencyKey: chatKeyOf(message.chatId, message.topicId),
    settle: CHAT_SETTLE,
  })
}

/** Stores a press on a card's button for the `telegram-button` job. */
export function queueTelegramButton(backend: Enqueue, press: ButtonPress) {
  return backend.enqueue({
    name: 'telegram-button',
    input: press,
    idempotencyKey: `telegram-button:${press.updateId}`,
    keepKeyForSeconds: ANSWERED_EVENT_KEEP_SECONDS,
  })
}

/** Stores a group's move to a supergroup for the `telegram-migrate` job. */
export function queueTelegramMigration(backend: Enqueue, migration: ChatMigration) {
  return backend.enqueue({
    name: 'telegram-migrate',
    input: migration,
    idempotencyKey: `telegram-migrate:${migration.updateId}`,
    keepKeyForSeconds: ANSWERED_EVENT_KEEP_SECONDS,
  })
}

/** Raised when a reply run is handed no message, which the queue never does. */
export class EmptyChatRunError extends Error {
  constructor(platform: string) {
    super(`${platform}: a reply run was handed no message to answer`)
    this.name = 'EmptyChatRunError'
  }
}

/** How many pending messages of one conversation one reply run takes. */
export const CHAT_BATCH = { max: 10 }

/**
 * How long a message waits for the next one of its conversation before the bot answers. Each new
 * message restarts the wait, up to `maxSeconds` after the first, so three messages typed in a row
 * get one answer instead of the first being answered alone.
 */
export const CHAT_SETTLE = { seconds: 3, maxSeconds: 12 }

/** A reply run may take this long: a turn with tools, charts and retries of the model. */
export const CHAT_TURN_SECONDS = 15 * 60

function asOne<T extends { text: string }>(platform: string, messages: readonly T[]): T {
  const last = messages.at(-1)
  if (last === undefined) throw new EmptyChatRunError(platform)
  if (messages.length === 1) return last
  return { ...last, text: messages.map((m) => m.text).join('\n\n') }
}

/** Slack messages sent in a row, as one: the last one, carrying every text in order. */
export function asOneSlackMessage(messages: readonly SlackMessage[]): SlackMessage {
  return asOne('slack', messages)
}

/** Telegram messages sent in a row, as one: the last one, carrying every text in order. */
export function asOneTelegramMessage(messages: readonly TelegramMessage[]): TelegramMessage {
  return asOne('telegram', messages)
}

/**
 * Whether a turn is the owner's: every message of its burst came from the owner. Only then does
 * what it says go to the bot's memory; a teammate in a group does not teach the bot.
 */
export function sentByOwner<Id extends string | number>(
  owner: Id | null,
  senders: readonly Id[],
): boolean {
  return owner !== null && senders.length > 0 && senders.every((sender) => sender === owner)
}

/** The owner's Slack user id, from `SLACK_OWNER_USER_ID`; null when it is not set. */
export function slackOwnerIdFrom(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.SLACK_OWNER_USER_ID?.trim() || null
}
