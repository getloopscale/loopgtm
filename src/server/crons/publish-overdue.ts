import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { overdueCards, publishKey } from '../queue/store'

/**
 * Queues the publish of approved cards whose job was lost (a crash between the decision and the
 * enqueue). The idempotency key is the card version, so a card whose job still waits is not queued twice.
 */
export default defineCron('publish-overdue', {
  schedule: '*/10 * * * *',
  async handler({ queue }) {
    for (const card of await overdueCards(getDb())) {
      queue.enqueue(
        'publish-draft',
        { draftId: card.id, version: card.version },
        { idempotencyKey: publishKey(card.id, card.version) },
      )
    }
  },
})
