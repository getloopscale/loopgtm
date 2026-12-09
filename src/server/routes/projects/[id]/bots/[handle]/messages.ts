import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { askBot, BotNotFoundError, listMessages } from '../../../../../bots/conversation'
import { BotError } from '../../../../../bots/store'
import { getDb } from '../../../../../db'
import { ownerOnly, viewProject } from '../../../../../panel/policy'

const params = z.object({ id: z.uuid(), handle: z.string().min(1).max(24) })

/** The latest messages of the conversation with one bot. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({
    messages: await listMessages(getDb(), params.id, params.handle),
  }))
  .build()

/**
 * Asks one bot something and answers with its reply. Owner only, like the CMO chat: a bot can start
 * tasks that spend money. Nothing it does publishes.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ message: z.string().trim().min(1).max(8000) }))
  .handler(async ({ params, body, request }) => {
    try {
      const reply = await askBot(getDb(), params.id, params.handle, body.message, {
        channel: 'app',
        signal: request.signal,
      })
      return { reply }
    } catch (error) {
      if (error instanceof BotNotFoundError) {
        return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
      }
      if (error instanceof BotError) {
        return Response.json({ error: 'bot_off', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
