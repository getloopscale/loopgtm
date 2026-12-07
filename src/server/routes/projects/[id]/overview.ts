import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { projectAnalytics } from '../../../analytics/project'
import { getDb } from '../../../db'
import { geoHistory } from '../../../geo/store'
import { googleStatus } from '../../../google/status'
import { chatgptConnection } from '../../../models/chatgpt-login'
import { buildOverview } from '../../../overview/build'
import { viewProject } from '../../../panel/policy'
import { rankHistory } from '../../../ranks/store'
import { connections } from '../../../social/connections'

/** The home screen of one project: what waits for the owner, what the agents did, and the week. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(({ params }) =>
    buildOverview(params.id, {
      db: getDb(),
      now: () => new Date(),
      analytics: projectAnalytics,
      google: () => googleStatus(),
      chatgptConnected: () => chatgptConnection().connected,
      social: () => connections(),
      ranks: (projectId) => rankHistory(getDb(), projectId),
      geo: (projectId) => geoHistory(getDb(), projectId),
    }),
  )
  .build()
