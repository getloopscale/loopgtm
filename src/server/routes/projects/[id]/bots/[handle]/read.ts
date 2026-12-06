import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { markRead } from '../../../../../bots/activity'
import { getDb } from '../../../../../db'
import { ownerOnly } from '../../../../../panel/policy'

/**
 * Marks the conversation with one bot as read, so its replies stop counting as unread. Owner only:
 * the unread count is the owner's, and a team member opening the conversation must not clear it.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), handle: z.string().min(1).max(24) }))
  .handler(async ({ params }) => {
    if (!(await markRead(getDb(), params.id, params.handle))) {
      return Response.json(
        { error: 'not_found', message: `There is no bot @${params.handle} in this project` },
        { status: 404 },
      )
    }
    return { read: true }
  })
  .build()
