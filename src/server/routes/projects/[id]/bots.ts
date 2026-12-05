import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { BOT_TOOLS } from '../../../bots/presets'
import { listBots } from '../../../bots/store'
import { getDb } from '../../../db'
import { viewProject } from '../../../panel/policy'

/** The project's team of bots, and the tools a bot can be given. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => ({
    bots: await listBots(getDb(), params.id),
    tools: BOT_TOOLS,
  }))
  .build()
