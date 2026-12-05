import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { marketingMixView } from '../../../mmm/history'
import { editProject, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The marketing mix model: how much history there is, and the fitted model once it is enough. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(({ params }) => marketingMixView(getDb(), params.id))
  .build()

/** Records the history and refits now instead of waiting for Monday; the GET shows it when done. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .handler(({ params, ctx }) => {
    ctx.queue.enqueue('fit-marketing-mix', { projectId: params.id })
    return Response.json({ queued: true }, { status: 202 })
  })
  .build()
