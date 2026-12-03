import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { editProject } from '../../../../panel/policy'

/** Reads the Google position of the project's tracked keywords now, in the background. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .handler(({ params, ctx }) => {
    ctx.queue.enqueue('track-ranks', { projectId: params.id })
    return { queued: true }
  })
  .build()
