import { defineJob } from 'loopzero/server/jobs'

import { getDb } from '../db'
import { jobBackend } from '../db/job-backend'
import { decideDraft, delayUntil, publishKey } from '../queue/store'
import { ownerIdFrom } from '../telegram/bot'
import { pressApprovalButton } from '../telegram/approval-press'
import { pressButton, SKIPPED_ON_TELEGRAM } from '../telegram/cards'
import { sharedTransport } from '../telegram/transport'
import { buttonPressSchema } from '../telegram/updates'

/**
 * Applies a button pressed on Telegram: a bot's Approve or Deny goes to the `bot-approval` job, and
 * an Approve or Skip under a card makes the same decision the queue page makes. One attempt only:
 * Telegram would show a second toast for one press.
 */
export default defineJob('telegram-button', {
  input: buttonPressSchema,
  maxAttempts: 1,
  async handler({ input, queue }) {
    const transport = sharedTransport()
    const tapped = await pressApprovalButton(input, {
      ownerId: ownerIdFrom(),
      enqueue: (job) => jobBackend().enqueue(job),
      answer: (callbackId, text) => transport.answerPress(callbackId, text),
      clearButtons: (chatId, messageId) => transport.clearButtons(chatId, messageId),
    })
    if (tapped !== 'not_ours') return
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
