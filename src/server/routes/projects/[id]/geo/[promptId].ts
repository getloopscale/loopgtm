import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { updatePrompt } from '../../../../geo/store'
import { editProject } from '../../../../panel/policy'

/** Turns a prompt on or off, or deletes it with its history. */
export const PATCH = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), promptId: z.uuid() }))
  .body(z.union([z.object({ enabled: z.boolean() }), z.object({ delete: z.literal(true) })]))
  .handler(async ({ params, body }) => {
    const row = await updatePrompt(getDb(), params.id, params.promptId, body)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
