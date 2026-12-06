import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { BotNotFoundError, welcomeBot } from '../../../../../bots/conversation'
import { BotError } from '../../../../../bots/store'
import { getDb } from '../../../../../db'
import { ownerOnly } from '../../../../../panel/policy'

const params = z.object({ id: z.uuid(), handle: z.string().min(1).max(24) })

/**
 * Lets a bot the owner just created open its conversation: it greets the owner and asks its first
 * question. Once only; a conversation that has messages answers 409. Owner only, like the chat.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .handler(async ({ params, request }) => {
    try {
      const reply = await welcomeBot(getDb(), params.id, params.handle, { signal: request.signal })
      return { reply }
    } catch (error) {
      if (error instanceof BotNotFoundError) {
        return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
      }
      if (error instanceof BotError) {
        return Response.json({ error: 'conflict', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
