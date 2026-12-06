import { parseButtonPress, parseInbound } from 'loopzero-gateway-telegram'
import { z } from 'zod'

/** A text message from a webhook update, with what the bot needs to route it in a group. */
export const telegramMessageSchema = z.object({
  updateId: z.number().int(),
  chatId: z.number().int(),
  /** `private`, `group` or `supergroup`; an update queued before groups existed was private. */
  chatType: z.enum(['private', 'group', 'supergroup']).default('private'),
  chatTitle: z.string().optional(),
  /** The forum topic, only when the group is a forum and the message is in one of its topics. */
  topicId: z.number().int().optional(),
  messageId: z.number().int().default(0),
  fromId: z.number().int(),
  fromName: z.string().optional(),
  text: z.string(),
  replyToFromId: z.number().int().optional(),
  replyToMessageId: z.number().int().optional(),
})

export type TelegramMessage = z.infer<typeof telegramMessageSchema>

/** A press on a callback button under one of the bot's messages. */
export const buttonPressSchema = z.object({
  updateId: z.number().int(),
  /** Telegram's id for the press, which the answer to it needs. */
  callbackId: z.string(),
  fromId: z.number().int(),
  chatId: z.number().int(),
  messageId: z.number().int(),
  data: z.string(),
})

export type ButtonPress = z.infer<typeof buttonPressSchema>

/**
 * A group that became a supergroup, which Telegram does when someone turns on topics or the group
 * grows: the new supergroup has another chat id, so the link and the threads have to follow it.
 */
export const chatMigrationSchema = z.object({
  updateId: z.number().int(),
  fromChatId: z.number().int(),
  toChatId: z.number().int(),
})

export type ChatMigration = z.infer<typeof chatMigrationSchema>

/** The raw fields `parseInbound` leaves out and a group needs. */
const rawUpdate = z.object({
  update_id: z.number().int(),
  message: z.object({
    chat: z.object({ type: z.string(), title: z.string().optional() }),
    is_topic_message: z.boolean().optional(),
    reply_to_message: z.object({ from: z.object({ id: z.number().int() }).optional() }).optional(),
  }),
})

const CHAT_TYPES = ['private', 'group', 'supergroup'] as const

function chatTypeOf(type: string) {
  return CHAT_TYPES.find((t) => t === type) ?? null
}

/**
 * The text message of a webhook update, or null for anything else (an edit, a photo without a
 * caption, a channel post, a member joining). The mapping is `loopzero-gateway-telegram`'s; this
 * adds the chat type and title, who the message replies to, and the forum topic.
 */
export function readMessageUpdate(payload: unknown): TelegramMessage | null {
  const event = parseInbound(payload)
  const raw = rawUpdate.safeParse(payload)
  if (!event || !raw.success || event.text === '') return null
  const chatType = chatTypeOf(raw.data.message.chat.type)
  const fromId = Number(event.sender.id)
  if (!chatType || !Number.isSafeInteger(fromId)) return null
  const { message } = raw.data
  // A reply in a supergroup that is not a forum carries the thread of the reply chain in
  // message_thread_id too; only is_topic_message says it is a forum topic.
  const topicId = message.is_topic_message ? event.telegram.threadId : undefined
  return {
    updateId: raw.data.update_id,
    chatId: event.telegram.chatId,
    chatType,
    ...(message.chat.title !== undefined ? { chatTitle: message.chat.title } : {}),
    ...(topicId !== undefined ? { topicId } : {}),
    messageId: event.telegram.messageId,
    fromId,
    ...(event.sender.displayName !== undefined ? { fromName: event.sender.displayName } : {}),
    text: event.text,
    ...(message.reply_to_message?.from ? { replyToFromId: message.reply_to_message.from.id } : {}),
    ...(event.replyTo !== undefined ? { replyToMessageId: Number(event.replyTo) } : {}),
  }
}

/** The button press of a webhook update, or null for anything else. */
export function readButtonUpdate(payload: unknown): ButtonPress | null {
  const press = parseButtonPress(payload)
  const updateId = z.object({ update_id: z.number().int() }).safeParse(payload)
  if (!press || !updateId.success || !press.channel || press.messageId === undefined) return null
  return {
    updateId: updateId.data.update_id,
    callbackId: press.id,
    fromId: Number(press.from.id),
    chatId: Number(press.channel.id),
    messageId: Number(press.messageId),
    data: press.data,
  }
}

const migrationNotice = z.object({
  update_id: z.number().int(),
  message: z.object({
    chat: z.object({ id: z.number().int() }),
    migrate_to_chat_id: z.number().int().optional(),
    migrate_from_chat_id: z.number().int().optional(),
  }),
})

/**
 * The migration a webhook update announces, or null. Telegram posts a notice in both chats: one in
 * the old group naming the new chat, and one in the new supergroup naming the old chat. Either is
 * enough, and moving the link twice changes nothing.
 */
export function readMigrationUpdate(payload: unknown): ChatMigration | null {
  const parsed = migrationNotice.safeParse(payload)
  if (!parsed.success) return null
  const { update_id: updateId, message } = parsed.data
  if (message.migrate_to_chat_id !== undefined) {
    return { updateId, fromChatId: message.chat.id, toChatId: message.migrate_to_chat_id }
  }
  if (message.migrate_from_chat_id !== undefined) {
    return { updateId, fromChatId: message.migrate_from_chat_id, toChatId: message.chat.id }
  }
  return null
}
