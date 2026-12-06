import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { decideDraft, delayUntil, publishKey } from '../queue/store'
import { callTelegram, ownerIdFrom } from '../telegram/bot'
import { pressButton, SKIPPED_ON_TELEGRAM } from '../telegram/cards'

/**
 * Applies an Approve or Skip pressed under a card on Telegram, the same decision the queue page
 * makes. One attempt only: Telegram would show a second toast for one press.
 */
export default defineJob('telegram-button', {
  input: z.object({
    updateId: z.number().int(),
    callbackId: z.string(),
    fromId: z.number().int(),
    chatId: z.number().int(),
    messageId: z.number().int(),
    data: z.string(),
  }),
  maxAttempts: 1,
  async handler({ input, queue }) {
    const token = process.env.TELEGRAM_BOT_TOKEN
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set')
    await pressButton(input, {
      ownerId: ownerIdFrom(),
      decide: (cardId, action) =>
        decideDraft(
          getDb(),
          (draftId, version, at) => {
            queue.enqueue(
              'publish-draft',
              { draftId, version },
              { idempotencyKey: publishKey(draftId, version), delaySeconds: delayUntil(at) },
            )
          },
          cardId,
          action === 'approve' ? { action } : { action, reason: SKIPPED_ON_TELEGRAM },
        ),
      answer: (callbackId, text) =>
        callTelegram({
          token,
          method: 'answerCallbackQuery',
          body: { callback_query_id: callbackId, text },
        }),
      clearButtons: (chatId, messageId) =>
        callTelegram({
          token,
          method: 'editMessageReplyMarkup',
          body: { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } },
        }),
    })
  },
})
