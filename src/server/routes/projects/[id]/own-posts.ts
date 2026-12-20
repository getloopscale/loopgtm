import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { addOwnPost } from '../../../queue/store'

/**
 * Puts a post the owner makes by hand on the project's calendar: planned for a date, or posted when
 * its address is given. LoopGTM never publishes it.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(
    z.object({
      channel: z.string().trim().min(1).max(40),
      account: z.string().trim().min(1).max(120),
      title: z.string().trim().min(1).max(300).optional(),
      body: z.string().trim().min(1).max(10_000),
      at: z.coerce.date(),
      url: z.url().optional(),
    }),
  )
  .handler(async ({ params, body }) => {
    const row = await addOwnPost(getDb(), { projectId: params.id, ...body })
    return Response.json(row, { status: 201 })
  })
  .build()
