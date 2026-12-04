import { route } from 'loopzero/server/define'

import { getDb } from '../db'
import { signedIn, visibleProjects } from '../panel/policy'
import { listQueue } from '../queue/store'

const DAY_MS = 24 * 3600 * 1000

/** The approval queue: every card waiting, failed or needing a check, and what was decided in a day. */
export const GET = route()
  .policy(signedIn)
  .handler(async ({ ctx }) => {
    const rows = await listQueue(getDb(), new Date(Date.now() - DAY_MS))
    const visible = await visibleProjects(ctx.subject)
    return visible ? rows.filter((r) => visible.includes(r.draft.projectId)) : rows
  })
  .build()
