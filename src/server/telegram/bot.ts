/** Telegram's limit on the text of one message. */
export const MAX_MESSAGE_CHARS = 4096

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** A text message someone sent the bot. */
export type TelegramMessage = {
  updateId: number
  chatId: number
  fromId: number
  text: string
}

/** A press on a button under one of the bot's messages. */
export type ButtonPress = {
  updateId: number
  /** Telegram's id for the press, which `answerCallbackQuery` needs. */
  callbackId: string
  fromId: number
  chatId: number
  messageId: number
  data: string
}

/** A button under a message: its label and the data Telegram sends back when it is pressed. */
export type Button = { text: string; data: string }

/** The text message in a webhook update, or null for anything else (photos, edits, joins). */
export function readTelegramMessage(payload: unknown): TelegramMessage | null {
  if (typeof payload !== 'object' || payload === null) return null
  const update = payload as {
    update_id?: unknown
    message?: { text?: unknown; chat?: { id?: unknown }; from?: { id?: unknown } }
  }
  const { message } = update
  if (
    typeof update.update_id !== 'number' ||
    typeof message?.text !== 'string' ||
    typeof message.chat?.id !== 'number' ||
    typeof message.from?.id !== 'number'
  ) {
    return null
  }
  return {
    updateId: update.update_id,
    chatId: message.chat.id,
    fromId: message.from.id,
    text: message.text,
  }
}

/** The button press in a webhook update, or null for anything else. */
export function readTelegramButton(payload: unknown): ButtonPress | null {
  if (typeof payload !== 'object' || payload === null) return null
  const update = payload as {
    update_id?: unknown
    callback_query?: {
      id?: unknown
      from?: { id?: unknown }
      message?: { message_id?: unknown; chat?: { id?: unknown } }
      data?: unknown
    }
  }
  const press = update.callback_query
  if (
    typeof update.update_id !== 'number' ||
    typeof press?.id !== 'string' ||
    typeof press.from?.id !== 'number' ||
    typeof press.message?.message_id !== 'number' ||
    typeof press.message.chat?.id !== 'number' ||
    typeof press.data !== 'string'
  ) {
    return null
  }
  return {
    updateId: update.update_id,
    callbackId: press.id,
    fromId: press.from.id,
    chatId: press.message.chat.id,
    messageId: press.message.message_id,
    data: press.data,
  }
}

/**
 * The bot a message is for, when it starts with its handle (`@quill write a post`), with the
 * request after the handle. Null for a message to the CMO.
 */
export function addressedBot(text: string): { handle: string; text: string } | null {
  const match = /^@([A-Za-z][A-Za-z0-9-]{1,23})\s+(\S[\s\S]*)$/.exec(text.trim())
  if (!match) return null
  return { handle: match[1]!.toLowerCase(), text: match[2]!.trim() }
}

/** The Telegram user id the bot answers, or null when none is set: then it answers nobody. */
export function ownerIdFrom(env: NodeJS.ProcessEnv = process.env): number | null {
  const id = Number(env.TELEGRAM_OWNER_ID)
  return env.TELEGRAM_OWNER_ID && Number.isSafeInteger(id) ? id : null
}

/** Calls one Bot API method and fails with the description Telegram returns. */
export async function callTelegram(opts: {
  token: string
  method: string
  body: Record<string, unknown>
  fetch?: Fetch
}): Promise<void> {
  const fetch = opts.fetch ?? globalThis.fetch
  const res = await fetch(`https://api.telegram.org/bot${opts.token}/${opts.method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(opts.body),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { description?: string }
    throw new Error(
      `Telegram ${opts.method} failed (${res.status}): ${body.description ?? res.statusText}`,
    )
  }
}

/**
 * Sends a text, split into as many messages as Telegram's length limit needs. Buttons go under
 * the last part.
 */
export async function sendTelegram(opts: {
  token: string
  chatId: number
  text: string
  buttons?: Button[]
  fetch?: Fetch
}): Promise<void> {
  const length = Math.max(opts.text.length, 1)
  for (let start = 0; start < length; start += MAX_MESSAGE_CHARS) {
    const last = start + MAX_MESSAGE_CHARS >= length
    await callTelegram({
      token: opts.token,
      method: 'sendMessage',
      fetch: opts.fetch,
      body: {
        chat_id: opts.chatId,
        text: opts.text.slice(start, start + MAX_MESSAGE_CHARS),
        ...(last && opts.buttons?.length
          ? {
              reply_markup: {
                inline_keyboard: [
                  opts.buttons.map((b) => ({ text: b.text, callback_data: b.data })),
                ],
              },
            }
          : {}),
      },
    })
  }
}

/**
 * Answers one message: the owner's goes to the bot named first (`@quill ...`) or else to the CMO,
 * and the answer goes back to the same chat; anyone else's is ignored without running a model. A
 * failure is told to the owner and rethrown.
 */
export async function answerTelegram(
  message: TelegramMessage,
  deps: {
    ownerId: number | null
    ask: (text: string, sessionId: string) => Promise<string>
    askBot: (handle: string, text: string) => Promise<string>
    send: (chatId: number, text: string) => Promise<void>
  },
): Promise<'answered' | 'ignored'> {
  if (deps.ownerId === null || message.fromId !== deps.ownerId) return 'ignored'
  const addressed = addressedBot(message.text)
  let answer: string
  try {
    answer = addressed
      ? `@${addressed.handle}\n${await deps.askBot(addressed.handle, addressed.text)}`
      : await deps.ask(message.text, `telegram:${message.chatId}`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const who = addressed ? `@${addressed.handle}` : 'The CMO'
    await deps.send(message.chatId, `${who} could not answer: ${reason}`)
    throw error
  }
  await deps.send(message.chatId, answer)
  return 'answered'
}
