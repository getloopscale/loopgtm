import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../../db'
import { ownerOnly } from '../../../../../panel/policy'
import { unlinkChat } from '../../../../../telegram/groups'

/**
 * Unlinks a Telegram group from the project: from then on the bot answers nothing there. The bot
 * stays in the group until someone removes it in Telegram. Owner only.
 */
export const DELETE = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), chatId: z.coerce.number().int() }))
  .handler(async ({ params }) => {
    const removed = await unlinkChat(getDb(), params.id, params.chatId)
    if (!removed) {
      return Response.json(
        { error: 'not_found', message: `Group ${params.chatId} is not linked to this project` },
        { status: 404 },
      )
    }
    return new Response(null, { status: 204 })
  })
  .build()
