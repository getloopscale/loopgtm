import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { ownerOnly } from '../../panel/policy'
import { startSlackConnect } from '../../slack/install'

/** Adds the LoopGTM Slack app to a workspace, whose members then talk to the project's bots. */
export const GET = route()
  .policy(ownerOnly)
  .query(z.object({ project: z.uuid() }))
  .handler(({ query }) => startSlackConnect(query.project))
  .build()
