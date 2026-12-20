import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { ownerOnly } from '../../../../panel/policy'
import { DecisionError, markOwnPostPosted } from '../../../../queue/store'

/** Records that a planned post went out by hand, at an address and a time. */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), postId: z.uuid() }))
  .body(z.object({ url: z.url(), at: z.coerce.date() }))
  .handler(async ({ params, body }) => {
    try {
      const row = await markOwnPostPosted(getDb(), params.id, params.postId, body)
      return row ?? Response.json({ error: 'not_found' }, { status: 404 })
    } catch (error) {
      if (error instanceof DecisionError) {
        return Response.json({ error: 'conflict', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
