import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { ownerOnly } from '../../../../panel/policy'

/** Asks the assistants every enabled prompt now; the answers show in the history when it ends. */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params, ctx }) => {
    ctx.queue.enqueue('geo-run', { projectId: params.id })
    return Response.json({ queued: true }, { status: 202 })
  })
  .build()
