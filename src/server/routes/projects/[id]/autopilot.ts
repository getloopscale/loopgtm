import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { editProject, viewProject } from '../../../panel/policy'
import { autopilot, setAutopilot } from '../../../team/store'

/** Whether the project's team works alone (see `projects.autopilot`). */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => ({ autopilot: await autopilot(getDb(), params.id) }))
  .build()

/**
 * Turns the autopilot on or off. On, blog cards publish without approval and reach the live site;
 * every social card still waits for the owner, who gets it in Slack.
 */
export const PUT = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ autopilot: z.boolean() }))
  .handler(async ({ params, body }) => {
    const row = await setAutopilot(getDb(), params.id, body.autopilot)
    if (!row) return Response.json({ error: 'not_found' }, { status: 404 })
    return { autopilot: row.autopilot }
  })
  .build()
