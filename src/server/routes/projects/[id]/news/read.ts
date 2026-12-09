import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { editProject } from '../../../../panel/policy'

/** Reads the project's news sources now, in the background. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .handler(({ params, ctx }) => {
    ctx.queue.enqueue('read-news', { projectId: params.id })
    return { queued: true }
  })
  .build()
