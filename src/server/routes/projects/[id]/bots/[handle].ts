import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { BotError, deleteBot, updateBot } from '../../../../bots/store'
import { botLookSchema } from '../../../../../shared/bot-look'
import { browserProfileSchema } from '../../../../../shared/browser-profile'
import { getDb } from '../../../../db'
import { editProject, ownerOnly } from '../../../../panel/policy'

const text = z.string().max(4000)

/**
 * Changes one bot's name, face, role, voice, instructions, tools, shared browser profile or
 * whether it is on.
 */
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
      tasks: z.array(z.string().max(60)).max(30).optional(),
      enabled: z.boolean().optional(),
      look: botLookSchema.nullable().optional(),
      browserProfile: browserProfileSchema.nullable().optional(),
      postsWithXConnection: z.boolean().optional(),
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

/** Deletes a bot the owner created, with its conversation and routines. A preset bot is turned off. */
export const DELETE = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), handle: z.string().min(1).max(24) }))
  .handler(async ({ params }) => {
    try {
      const deleted = await deleteBot(getDb(), params.id, params.handle)
      return deleted
        ? { deleted: true }
        : Response.json(
            { error: 'not_found', message: `The project has no bot @${params.handle}` },
            { status: 404 },
          )
    } catch (error) {
      if (error instanceof BotError) {
        return Response.json({ error: 'preset_bot', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
