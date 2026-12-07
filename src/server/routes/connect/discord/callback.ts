import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'

import { getDb } from '../../../db'
import { projects } from '../../../db/schema'
import { saveGuild } from '../../../discord/guilds'
import { finishDiscordConnect } from '../../../discord/install'
import { ownerOnly } from '../../../panel/policy'

/** Where Discord sends the owner back. The state cookie and the owner's session are the checks. */
export const GET = route()
  .policy(ownerOnly)
  .handler(({ request }) => {
    const db = getDb()
    return finishDiscordConnect(request, {
      save: (guild) => saveGuild(db, guild),
      projectExists: async (id) =>
        (await db.select({ id: projects.id }).from(projects).where(eq(projects.id, id))).length > 0,
    })
  })
  .build()
