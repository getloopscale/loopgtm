import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { startDiscordConnect } from '../../discord/install'
import { ownerOnly } from '../../panel/policy'

/** Adds the LoopGTM bot to a Discord server, whose members then talk to the project's bots. */
export const GET = route()
  .policy(ownerOnly)
  .query(z.object({ project: z.uuid() }))
  .handler(({ query }) => startDiscordConnect(query.project))
  .build()
