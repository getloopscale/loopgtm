import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { setReleasePosts, unfollowRepo } from '../../../../github/store'
import { editProject } from '../../../../panel/policy'

/** Turns the posts about a repository's releases on or off. */
export const PATCH = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), repoId: z.uuid() }))
  .body(z.object({ releasePosts: z.boolean() }))
  .handler(async ({ params, body }) => {
    if (!(await setReleasePosts(getDb(), params.id, params.repoId, body.releasePosts))) {
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    return { releasePosts: body.releasePosts }
  })
  .build()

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
