import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { suggestPrompts } from '../../../../geo/store'
import { editProject } from '../../../../panel/policy'

/** Ten prompts a buyer might ask, written from the strategy documents. Nothing is saved. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params, request }) => {
    try {
      return { prompts: await suggestPrompts(getDb(), params.id, request.signal) }
    } catch (error) {
      return Response.json(
        { error: 'unavailable', message: error instanceof Error ? error.message : String(error) },
        { status: 409 },
      )
    }
  })
  .build()
