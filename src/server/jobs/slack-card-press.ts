import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { DecisionError, DoesNotFitError, decideDraft, delayUntil, publishKey } from '../queue/store'
import { replaceSlackMessage } from '../slack/approval-press'

/** The reason a card skipped from Slack carries. */
export const SKIPPED_ON_SLACK = 'Skipped in Slack'

/**
 * Applies the owner's Publish or Skip under a card sent in Slack: the same decision the queue page
 * makes. The message is then replaced with what happened, so the buttons cannot be pressed twice.
 * One attempt only: a second one would decide a card the first one already decided.
 */
export default defineJob('slack-card-press', {
  input: z.object({
    cardId: z.uuid(),
    action: z.enum(['publish', 'skip']),
    responseUrl: z.url().optional(),
  }),
  maxAttempts: 1,
  async handler({ input, queue }) {
    let outcome: string
    try {
      const card = await decideDraft(
        getDb(),
        (draftId, version, at) => {
          queue.enqueue(
            'publish-draft',
            { draftId, version },
            { idempotencyKey: publishKey(draftId, version), delaySeconds: delayUntil(at) },
          )
        },
        input.cardId,
        input.action === 'publish'
          ? { action: 'approve' }
          : { action: 'skip', reason: SKIPPED_ON_SLACK },
      )
      outcome = !card
        ? 'This card is no longer in the queue.'
        : input.action === 'skip'
          ? 'Skipped. It will not go out.'
          : card.status === 'scheduled' && card.scheduledFor
            ? `Approved. It goes out at ${card.scheduledFor.toISOString().slice(11, 16)} UTC, so it does not follow another ${card.channel} post too closely.`
            : 'Approved. It goes out now.'
    } catch (error) {
      if (!(error instanceof DecisionError || error instanceof DoesNotFitError)) throw error
      outcome = `Nothing changed: ${error.message}`
    }
    if (input.responseUrl) await replaceSlackMessage(input.responseUrl, outcome)
  },
})
