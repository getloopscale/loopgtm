/** Telegram's limit on the text of one message. */
const MAX_MESSAGE_CHARS = 4096

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** A text message someone sent the bot. */
export type TelegramMessage = {
  updateId: number
  chatId: number
  fromId: number
  text: string
}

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

/** The Telegram user id the bot answers, or null when none is set: then it answers nobody. */
export function ownerIdFrom(env: NodeJS.ProcessEnv = process.env): number | null {
  const id = Number(env.TELEGRAM_OWNER_ID)
  return env.TELEGRAM_OWNER_ID && Number.isSafeInteger(id) ? id : null
}

/** Sends a text, split into as many messages as Telegram's length limit needs. */
export async function sendTelegram(opts: {
  token: string
  chatId: number
  text: string
  fetch?: Fetch
}): Promise<void> {
  const fetch = opts.fetch ?? globalThis.fetch
  for (let start = 0; start < Math.max(opts.text.length, 1); start += MAX_MESSAGE_CHARS) {
    const res = await fetch(`https://api.telegram.org/bot${opts.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: opts.chatId,
        text: opts.text.slice(start, start + MAX_MESSAGE_CHARS),
      }),
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { description?: string }
      throw new Error(
        `Telegram sendMessage failed (${res.status}): ${body.description ?? res.statusText}`,
      )
    }
  }
}

/**
 * Answers one message: the owner's goes to the CMO and the answer goes back to the same chat;
 * anyone else's is ignored without running the model. A failure is told to the owner and rethrown.
 */
export async function answerTelegram(
  message: TelegramMessage,
  deps: {
    ownerId: number | null
    ask: (text: string, sessionId: string) => Promise<string>
    send: (chatId: number, text: string) => Promise<void>
  },
): Promise<'answered' | 'ignored'> {
  if (deps.ownerId === null || message.fromId !== deps.ownerId) return 'ignored'
  let answer: string
  try {
    answer = await deps.ask(message.text, `telegram:${message.chatId}`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    await deps.send(message.chatId, `The CMO could not answer: ${reason}`)
    throw error
  }
  await deps.send(message.chatId, answer)
  return 'answered'
}
