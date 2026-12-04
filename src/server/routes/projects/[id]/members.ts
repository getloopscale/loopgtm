import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { ownerOnly, viewProject } from '../../../panel/policy'
import { inviteMember, listMembers, TeamError } from '../../../team/store'

const params = z.object({ id: z.uuid() })

/** Who was invited to the project, and as what. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => listMembers(getDb(), params.id))
  .build()

/** Invites a GitHub login as a viewer or an editor, or changes its role. They sign in with GitHub. */
export const PUT = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ login: z.string().trim().min(1).max(39), role: z.enum(['viewer', 'editor']) }))
  .handler(async ({ params, body }) => {
    try {
      return await inviteMember(getDb(), { projectId: params.id, ...body })
    } catch (error) {
      if (error instanceof TeamError) {
        return Response.json({ error: 'invalid', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
