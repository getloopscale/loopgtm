import type { OutboundButtonRows, SendResult } from 'loopzero-gateway'
import { TelegramAdapter } from 'loopzero-gateway-telegram'

/** Where a message goes: a chat and, in a forum group, one of its topics. */
export type TelegramPlace = { chatId: number; topicId?: number }

/** What the app sends to Telegram and reads from it, so the domain code never builds API calls. */
export interface TelegramTransport {
  /** The bot's own account, which group messages mention and reply to. */
  me(): Promise<{ id: number; username: string }>
  /** Sends a text, split as Telegram's limit needs; returns the id of the last part. */
  send(
    place: TelegramPlace,
    text: string,
    opts?: { buttons?: OutboundButtonRows; replyTo?: number; markdown?: boolean },
  ): Promise<number>
  /** Sends an image with a short caption; returns its message id. */
  sendImage(
    place: TelegramPlace,
    png: Uint8Array,
    caption: string,
    opts?: { replyTo?: number },
  ): Promise<number>
  /** Replaces the text of a message the bot sent, and its buttons (none when left out). */
  edit(
    place: TelegramPlace,
    messageId: number,
    text: string,
    opts?: { buttons?: OutboundButtonRows },
  ): Promise<void>
  /** Takes the buttons off a message and leaves its text as it is. */
  clearButtons(chatId: number, messageId: number): Promise<void>
  /** Puts an emoji reaction on a message, the sign that the bot is on it. */
  react(chatId: number, messageId: number, emoji: string): Promise<void>
  /** Stops the spinner on a pressed button, with a short notice. */
  answerPress(pressId: string, text: string): Promise<void>
  /** The adapter, for the gateway helpers that drive one (a progress checklist). */
  readonly adapter: TelegramAdapter
}

/** A refusal or failure Telegram answered, with the method and the reason it gave. */
export class TelegramSendError extends Error {
  constructor(
    readonly action: string,
    readonly code: string,
    message: string,
  ) {
    super(`Telegram ${action} failed (${code}): ${message}`)
    this.name = 'TelegramSendError'
  }
}

/** The message id of a result Telegram accepted; a refusal is thrown with its reason. */
function accepted(action: string, result: SendResult): string | undefined {
  if (!result.ok) {
    throw new TelegramSendError(
      action,
      result.error?.code ?? 'unknown',
      result.error?.message ?? 'no reason given',
    )
  }
  return result.messageId
}

function channelOf(place: TelegramPlace) {
  return {
    id: String(place.chatId),
    type: place.topicId === undefined ? ('group' as const) : ('thread' as const),
    ...(place.topicId === undefined ? {} : { topicId: String(place.topicId) }),
  }
}

/**
 * The transport over `loopzero-gateway-telegram`, in webhook mode: updates arrive through the
 * webhook route, so the adapter only calls the Bot API. It connects once per process, on first
 * use, which also reads the bot's own account.
 */
export function telegramTransport(
  token: string,
  opts: { apiBase?: string } = {},
): TelegramTransport {
  const adapter = new TelegramAdapter({
    token,
    inbound: 'webhook',
    ...(opts.apiBase ? { apiBase: opts.apiBase } : {}),
  })
  let connecting: Promise<void> | undefined
  const ready = () => {
    connecting ??= adapter.connect().then((connected) => {
      if (!connected) {
        connecting = undefined
        throw new TelegramSendError('getMe', 'connect_failed', 'the bot token was refused')
      }
    })
    return connecting
  }
  return {
    adapter,
    async me() {
      await ready()
      const { id, username } = adapter.getBot().botInfo
      if (!username) throw new TelegramSendError('getMe', 'no_username', 'the bot has no username')
      return { id, username }
    },
    async send(place, text, opts = {}) {
      await ready()
      const messageId = accepted(
        'sendMessage',
        await adapter.sendMessage({
          channel: channelOf(place),
          text,
          ...(opts.markdown ? { format: 'markdown' as const } : {}),
          ...(opts.buttons ? { buttons: opts.buttons } : {}),
          ...(opts.replyTo === undefined ? {} : { replyTo: String(opts.replyTo) }),
        }),
      )
      return Number(messageId)
    },
    async sendImage(place, png, caption, opts = {}) {
      await ready()
      const messageId = accepted(
        'sendPhoto',
        await adapter.sendMessage({
          channel: channelOf(place),
          text: caption,
          attachments: [
            { kind: 'image', mediaType: 'image/png', data: png, filename: 'chart.png' },
          ],
          ...(opts.replyTo === undefined ? {} : { replyTo: String(opts.replyTo) }),
        }),
      )
      return Number(messageId)
    },
    async edit(place, messageId, text, opts = {}) {
      await ready()
      accepted(
        'editMessageText',
        await adapter.editMessage(String(messageId), {
          channel: channelOf(place),
          text,
          buttons: opts.buttons ?? [],
        }),
      )
    },
    async clearButtons(chatId, messageId) {
      await ready()
      try {
        // The adapter edits text and buttons together; Telegram's markup-only edit keeps the text.
        await adapter.getBot().api.editMessageReplyMarkup(chatId, messageId, {
          reply_markup: { inline_keyboard: [] },
        })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new TelegramSendError('editMessageReplyMarkup', 'platform_error', reason)
      }
    },
    async react(chatId, messageId, emoji) {
      await ready()
      accepted('setMessageReaction', await adapter.react(String(chatId), String(messageId), emoji))
    },
    async answerPress(pressId, text) {
      await ready()
      accepted('answerCallbackQuery', await adapter.answerButtonPress(pressId, { text }))
    },
  }
}

let shared: TelegramTransport | undefined

/**
 * The process's transport, built from TELEGRAM_BOT_TOKEN, and TELEGRAM_API_BASE when the Bot API
 * is not Telegram's own (a self-hosted Bot API server); fails when the token is not set.
 */
export function sharedTransport(env: NodeJS.ProcessEnv = process.env): TelegramTransport {
  const token = env.TELEGRAM_BOT_TOKEN
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set')
  shared ??= telegramTransport(token, { apiBase: env.TELEGRAM_API_BASE })
  return shared
}
