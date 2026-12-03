import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runChatTurn } from '../models/run'
import { answerTelegram, ownerIdFrom, sendTelegram } from '../telegram/bot'

/**
 * Answers one Telegram message with the CMO chat. One attempt only: a retry after the answer was
 * sent would send it twice, and Telegram gives no way to tell whether it arrived.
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
      send: (chatId, text) => sendTelegram({ token, chatId, text }),
    })
  },
})
