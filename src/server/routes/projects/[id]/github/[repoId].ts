import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { unfollowRepo } from '../../../../github/store'
import { editProject } from '../../../../panel/policy'

/** Stops following a repository. */
export const DELETE = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), repoId: z.uuid() }))
  .handler(async ({ params }) => {
    if (!(await unfollowRepo(getDb(), params.id, params.repoId))) {
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    return { removed: true }
  })
  .build()
