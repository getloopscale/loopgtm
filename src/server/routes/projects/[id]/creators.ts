import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { listCreators } from '../../../influencers/store'
import { viewProject } from '../../../panel/policy'

/** The creators the outreach agent found, each with the search result it came from. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => listCreators(getDb(), params.id))
  .build()
