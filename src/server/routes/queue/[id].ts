import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../db'
import { ownerOnly } from '../../panel/policy'
import { decideDraft, DecisionError, delayUntil, publishKey } from '../../queue/store'

const decision = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('edit'), body: z.string().trim().min(1).max(40_000) }),
  z.object({ action: z.literal('skip'), reason: z.string().trim().min(1).max(500) }),
])

/** The owner approves, edits or skips one card. Approving queues its publish for now or its time. */
export const POST = route()
  .policy(ownerOnly)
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
      if (error instanceof DecisionError) {
        return Response.json({ error: 'conflict', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
