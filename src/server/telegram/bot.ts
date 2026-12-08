import { addressedBot } from '../../shared/handles'
import type { TelegramMessage } from './updates'

export { addressedBot }
export type { TelegramMessage }

/** Telegram's limit on the text of one message. */
export const MAX_MESSAGE_CHARS = 4096

/** The Telegram user id the bot answers, or null when none is set: then it answers nobody. */
export function ownerIdFrom(env: NodeJS.ProcessEnv = process.env): number | null {
  const id = Number(env.TELEGRAM_OWNER_ID)
  return env.TELEGRAM_OWNER_ID && Number.isSafeInteger(id) ? id : null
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
    /** A bot's answer, with the images of its charts and tables when it drew any. */
    askBot: (handle: string, text: string) => Promise<string | BotReply>
    send: (chatId: number, text: string) => Promise<void>
    sendImage?: (chatId: number, png: Uint8Array, caption: string) => Promise<void>
    warn?: (message: string) => void
  },
): Promise<'answered' | 'ignored'> {
  if (deps.ownerId === null || message.fromId !== deps.ownerId) return 'ignored'
  const addressed = addressedBot(message.text)
  let answer: string
  let images: BotReply['images'] = []
  try {
    if (addressed) {
      const reply = await deps.askBot(addressed.handle, addressed.text)
      const { text, images: drawn } =
        typeof reply === 'string' ? { text: reply, images: [] } : reply
      answer = `@${addressed.handle}\n${text}`
      images = drawn
    } else {
      answer = await deps.ask(message.text, `telegram:${message.chatId}`)
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const who = addressed ? `@${addressed.handle}` : 'The CMO'
    await deps.send(message.chatId, `${who} could not answer: ${reason}`)
    throw error
  }
  await deps.send(message.chatId, answer)
  for (const image of deps.sendImage ? images : []) {
    // The text is out already; an image that fails is written down and the rest still go.
    await deps.sendImage!(message.chatId, image.png, image.caption).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      const warn = deps.warn ?? ((m: string) => console.warn(m))
      warn(`telegram:${message.chatId}: the image "${image.caption}" was not sent: ${reason}`)
    })
  }
  return 'answered'
}

/** A bot's answer for the owner's chat, with its charts and tables drawn as images. */
export type BotReply = { text: string; images: { png: Uint8Array; caption: string }[] }
