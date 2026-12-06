import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { BOT_TOOLS } from '../../../bots/presets'
import { designBot } from '../../../bots/design'
import { BotError, listBots } from '../../../bots/store'
import { getDb } from '../../../db'
import { ownerOnly, viewProject } from '../../../panel/policy'

/** The project's team of bots, and the tools a bot can be given. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => ({
    bots: await listBots(getDb(), params.id),
    tools: BOT_TOOLS,
  }))
  .build()

/**
 * Creates a bot from the owner's description: a model proposes its name, role, voice, instructions,
 * tools and tasks, and the team checks them before saving. Owner only: it runs a model.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ description: z.string().trim().min(10).max(2000) }))
  .handler(async ({ params, body, request }) => {
    try {
      const bot = await designBot(getDb(), params.id, body.description, { signal: request.signal })
      return Response.json(bot, { status: 201 })
    } catch (error) {
      if (error instanceof BotError) {
        return Response.json({ error: 'invalid_bot', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
