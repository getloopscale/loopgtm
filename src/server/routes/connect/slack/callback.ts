import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'

import { getDb } from '../../../db'
import { projects } from '../../../db/schema'
import { ownerOnly } from '../../../panel/policy'
import { finishSlackConnect } from '../../../slack/install'
import { saveWorkspace, slackTokenStore } from '../../../slack/workspaces'

/** Where Slack sends the owner back. The state cookie and the owner's session are the checks. */
export const GET = route()
  .policy(ownerOnly)
  .handler(({ request }) => {
    const db = getDb()
    return finishSlackConnect(request, {
      save: (workspace) => saveWorkspace(db, workspace),
      store: slackTokenStore(),
      projectExists: async (id) =>
        (await db.select({ id: projects.id }).from(projects).where(eq(projects.id, id))).length > 0,
    })
  })
  .build()
