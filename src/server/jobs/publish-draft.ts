import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { PublishError } from '../queue/publish'
import { publisherFor } from '../queue/publishers'
import { publishDraft, publishKey } from '../queue/store'

/** Wait before the one retry a refusal allows, so a rate limit has passed. */
const RETRY_DELAY_SECONDS = 60

/**
 * Publishes one approved card. One attempt per job: the framework cannot know whether a post was
 * created, so a retry is decided here, and only when the platform proved nothing was (`publish.ts`).
 */
export default defineJob('publish-draft', {
  input: z.object({ draftId: z.uuid(), version: z.number().int().positive() }),
  maxAttempts: 1,
  async handler({ input, queue }) {
    const outcome = await publishDraft(getDb(), input.draftId, input.version, async (card) => {
      const publish = publisherFor(card.channel)
      if (!publish) {
        // Nothing was sent, so the card cannot be on the platform.
        throw new PublishError(`No publisher for the ${card.channel} channel yet`, {
          created: false,
          retryable: false,
        })
      }
      return publish({
        id: card.id,
        title: card.title,
        body: card.body,
        media: card.media,
        payload: card.payload,
        attempt: card.publishAttempts,
      })
    })
    if (outcome.state === 'retry') {
      queue.enqueue('publish-draft', input, {
        idempotencyKey: `${publishKey(input.draftId, input.version)}:retry`,
        delaySeconds: RETRY_DELAY_SECONDS,
      })
    }
  },
})
