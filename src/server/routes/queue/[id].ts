import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../db'
import { editCard } from '../../panel/policy'
import {
  decideDraft,
  DecisionError,
  delayUntil,
  DoesNotFitError,
  publishKey,
} from '../../queue/store'

const decision = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('edit'), body: z.string().trim().min(1).max(40_000) }),
  z.object({ action: z.literal('skip'), reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal('confirm-published'), url: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal('confirm-not-published') }),
  z.object({ action: z.literal('try-again') }),
])

/**
 * The owner approves, edits or skips one card, or says what the channel shows for a card whose
 * publish may have happened. Approving, saying the post did not go out, or trying a failed card
 * again queues its publish.
 */
export const POST = route()
  .policy(editCard)
  .params(z.object({ id: z.uuid() }))
  .body(decision)
  .handler(async ({ params, body, ctx }) => {
    try {
      const row = await decideDraft(
        getDb(),
        (draftId, version, at) => {
          ctx.queue.enqueue(
            'publish-draft',
            { draftId, version },
            { idempotencyKey: publishKey(draftId, version), delaySeconds: delayUntil(at) },
          )
        },
        params.id,
        body,
      )
      return row ?? Response.json({ error: 'not_found' }, { status: 404 })
    } catch (error) {
      if (error instanceof DoesNotFitError) {
        return Response.json({ error: 'invalid', message: error.message }, { status: 422 })
      }
      if (error instanceof DecisionError) {
        return Response.json({ error: 'conflict', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
