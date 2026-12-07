import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../../db'
import { leaveGuild } from '../../../../../discord/bot'
import { removeGuild } from '../../../../../discord/guilds'
import { ownerOnly } from '../../../../../panel/policy'

/**
 * Disconnects a Discord server from the project: nothing answers there any more and the bot leaves
 * the server. A bot that cannot leave (already removed, or Discord unreachable) is written to the
 * log; the server is unlinked either way. Owner only.
 */
export const DELETE = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), guildId: z.string().regex(/^\d{15,22}$/) }))
  .handler(async ({ params }) => {
    const removed = await removeGuild(getDb(), params.id, params.guildId)
    if (!removed) {
      return Response.json(
        { error: 'not_found', message: `Server ${params.guildId} is not linked to this project` },
        { status: 404 },
      )
    }
    await leaveGuild(params.guildId).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      console.warn(`discord:${params.guildId}: unlinked, but the bot could not leave: ${reason}`)
    })
    return new Response(null, { status: 204 })
  })
  .build()
