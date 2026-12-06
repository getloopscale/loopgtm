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
