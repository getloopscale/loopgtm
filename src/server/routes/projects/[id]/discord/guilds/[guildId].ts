import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../../db'
import { leaveGuild } from '../../../../../discord/bot'
import { removeGuild, setGuildChannel } from '../../../../../discord/guilds'
import { ownerOnly } from '../../../../../panel/policy'

const snowflake = z.string().regex(/^\d{15,22}$/)
const params = z.object({ id: z.uuid(), guildId: snowflake })

/**
 * Sets the one channel the team answers in on this server (and the threads opened in it), or null
 * to answer in any channel again. While set, direct messages to the bot reach no project. Owner
 * only.
 */
export const PATCH = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ answerChannelId: snowflake.nullable() }))
  .handler(async ({ params, body }) => {
    const updated = await setGuildChannel(getDb(), params.id, params.guildId, body.answerChannelId)
    if (!updated) {
      return Response.json(
        { error: 'not_found', message: `Server ${params.guildId} is not linked to this project` },
        { status: 404 },
      )
    }
    return new Response(null, { status: 204 })
  })
  .build()

/**
 * Disconnects a Discord server from the project: nothing answers there any more and the bot leaves
 * the server. A bot that cannot leave (already removed, or Discord unreachable) is written to the
 * log; the server is unlinked either way. Owner only.
 */
export const DELETE = route()
  .policy(ownerOnly)
  .params(params)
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
