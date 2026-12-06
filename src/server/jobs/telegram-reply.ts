import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { askBot, BotNotFoundError } from '../bots/conversation'
import { listBots } from '../bots/store'
import { getDb } from '../db'
import { runChatTurn } from '../models/run'
import { answerTelegram, ownerIdFrom, sendTelegram } from '../telegram/bot'
import { telegramProjectId } from '../telegram/team'

/**
 * Answers one Telegram message with the bot named first (`@quill ...`) or with the CMO chat. One
 * attempt only: a retry after the answer was sent would send it twice, and Telegram gives no way to
 * tell whether it arrived.
 */
export default defineJob('telegram-reply', {
  input: z.object({
    updateId: z.number().int(),
    chatId: z.number().int(),
    fromId: z.number().int(),
    text: z.string(),
  }),
  maxAttempts: 1,
  async handler({ input, signal }) {
    const token = process.env.TELEGRAM_BOT_TOKEN
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set')
    await answerTelegram(input, {
      ownerId: ownerIdFrom(),
      ask: (message, sessionId) =>
        runChatTurn({
          message,
          sessionId,
          signal,
          ledger: { agent: 'chat', projectId: null },
        }),
      askBot: async (handle, text) => {
        const db = getDb()
        const projectId = await telegramProjectId(db)
        try {
          return await askBot(db, projectId, handle, text, { channel: 'telegram', signal })
        } catch (error) {
          if (!(error instanceof BotNotFoundError)) throw error
          const team = (await listBots(db, projectId)).map((b) => `@${b.handle}`)
          throw new Error(`There is no @${handle}. The team: ${team.join(', ')}`)
        }
      },
      send: (chatId, text) => sendTelegram({ token, chatId, text }),
    })
  },
})
