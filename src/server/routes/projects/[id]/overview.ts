import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { buildOverview } from '../../../overview/build'
import { overviewDeps } from '../../../overview/deps'
import { viewProject } from '../../../panel/policy'

/** The home screen of one project: the diagnosis, the daily numbers and what the agents did. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(({ params }) => buildOverview(params.id, overviewDeps()))
  .build()
