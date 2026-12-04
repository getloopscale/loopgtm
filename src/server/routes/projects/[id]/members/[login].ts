import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { ownerOnly } from '../../../../panel/policy'
import { removeMember } from '../../../../team/store'

/** Takes a login off the project. A member with no project left can no longer sign in. */
export const DELETE = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), login: z.string().min(1).max(39) }))
  .handler(async ({ params }) => {
    await removeMember(getDb(), params.id, params.login)
    return new Response(null, { status: 204 })
  })
  .build()
