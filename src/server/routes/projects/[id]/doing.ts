import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { teamDoing } from '../../../bots/doing'
import { viewProject } from '../../../panel/policy'

/** What the bots of the project are doing now, for the page to show while it waits for an answer. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(({ params }) => ({ doing: teamDoing(params.id) }))
  .build()
