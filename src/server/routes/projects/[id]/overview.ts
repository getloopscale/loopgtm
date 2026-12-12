import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { projectDaily } from '../../../analytics/project'
import { getDb } from '../../../db'
import { geoHistory } from '../../../geo/store'
import { googleStatus } from '../../../google/status'
import { chatgptConnection } from '../../../models/chatgpt-login'
import { buildOverview } from '../../../overview/build'
import { viewProject } from '../../../panel/policy'
import { connections } from '../../../social/connections'

/** The home screen of one project: the diagnosis, the daily numbers and what the agents did. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(({ params }) =>
    buildOverview(params.id, {
      db: getDb(),
      now: () => new Date(),
      daily: projectDaily,
      google: () => googleStatus(),
      chatgptConnected: () => chatgptConnection().connected,
      social: () => connections(),
      geo: (projectId) => geoHistory(getDb(), projectId),
    }),
  )
  .build()
