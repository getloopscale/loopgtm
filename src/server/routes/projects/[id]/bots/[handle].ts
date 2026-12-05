import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { BotError, updateBot } from '../../../../bots/store'
import { getDb } from '../../../../db'
import { editProject } from '../../../../panel/policy'

const text = z.string().max(4000)

/** Changes one bot's name, role, voice, instructions, tools or whether it is on. */
export const PATCH = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), handle: z.string().min(1).max(24) }))
  .body(
    z.object({
      name: z.string().max(60).optional(),
      role: z.string().max(200).optional(),
      voice: text.optional(),
      instructions: text.optional(),
      tools: z.array(z.string().max(60)).max(30).optional(),
      enabled: z.boolean().optional(),
    }),
  )
  .handler(async ({ params, body }) => {
    try {
      const row = await updateBot(getDb(), params.id, params.handle, body)
      return row ?? Response.json({ error: 'not_found' }, { status: 404 })
    } catch (error) {
      if (error instanceof BotError) {
        return Response.json({ error: 'invalid_bot', message: error.message }, { status: 400 })
      }
      throw error
    }
  })
  .build()
