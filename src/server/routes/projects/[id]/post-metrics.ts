import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { viewProject } from '../../../panel/policy'
import { postsWithMetrics } from '../../../social/metrics'

/** The project's published posts of the last 30 days with their latest metrics. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => ({ posts: await postsWithMetrics(getDb(), params.id) }))
  .build()
