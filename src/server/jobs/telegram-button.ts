import { defineJob } from 'loopzero/server/jobs'

import { getDb } from '../db'
import { decideDraft, delayUntil, publishKey } from '../queue/store'
import { ownerIdFrom } from '../telegram/bot'
import { pressButton, SKIPPED_ON_TELEGRAM } from '../telegram/cards'
import { sharedTransport } from '../telegram/transport'
import { buttonPressSchema } from '../telegram/updates'

/**
 * Applies an Approve or Skip pressed under a card on Telegram, the same decision the queue page
 * makes. One attempt only: Telegram would show a second toast for one press.
 */
export default defineJob('telegram-button', {
  input: buttonPressSchema,
  maxAttempts: 1,
  async handler({ input, queue }) {
    const transport = sharedTransport()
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
      answer: (callbackId, text) => transport.answerPress(callbackId, text),
      clearButtons: (chatId, messageId) => transport.clearButtons(chatId, messageId),
    })
  },
})
