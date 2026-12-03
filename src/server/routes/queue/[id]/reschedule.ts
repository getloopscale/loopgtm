import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { DecisionError, delayUntil, publishKey, rescheduleDraft } from '../../../queue/store'

/** Moves a card to another time, as dragging it on the calendar does. */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ at: z.coerce.date() }))
  .handler(async ({ params, body, ctx }) => {
    try {
      const row = await rescheduleDraft(
        getDb(),
        (draftId, version, at) => {
          ctx.queue.enqueue(
            'publish-draft',
            { draftId, version },
            { idempotencyKey: publishKey(draftId, version), delaySeconds: delayUntil(at) },
          )
        },
        params.id,
        body.at,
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
