import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { projectAnalytics } from '../../../analytics/project'
import { viewProject } from '../../../panel/policy'

/** Visits, sign ups by source, Google search and what was published, per week (module 20). */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .query(z.object({ weeks: z.coerce.number().int().min(1).max(52).default(8) }))
  .handler(({ params, query }) => projectAnalytics(params.id, query.weeks))
  .build()
