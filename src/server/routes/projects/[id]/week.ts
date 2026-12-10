import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { jobBackend } from '../../../db/job-backend'
import { ownerOnly, viewProject } from '../../../panel/policy'
import type { Database } from '../../../db'
import {
  latestWeek,
  startWeek,
  WeekProjectNotFoundError,
  WeekRunActiveError,
} from '../../../week/run'

const params = z.object({ id: z.uuid() })

/**
 * The answer to a press: 202 with the queued run, 409 while the project has one queued or running,
 * 404 for a project that does not exist. Any other error goes up.
 */
export async function startWeekResponse(
  db: Database,
  projectId: string,
  enqueue: (runId: string) => Promise<unknown>,
): Promise<Response> {
  try {
    return Response.json(await startWeek(db, projectId, enqueue), { status: 202 })
  } catch (error) {
    if (error instanceof WeekRunActiveError) {
      return Response.json({ error: 'week_running', message: error.message }, { status: 409 })
    }
    if (error instanceof WeekProjectNotFoundError) {
      return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
    }
    throw error
  }
}

/** The project's latest "Run the week", step by step, or null before the first press. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => latestWeek(getDb(), params.id))
  .build()

/**
 * Starts "Run the week": the agents run one after the other in the background, and the GET follows
 * them. Owner only, like the automations: every step calls a model on the owner's subscription.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .handler(({ params }) =>
    startWeekResponse(getDb(), params.id, (runId) =>
      jobBackend().enqueue({ name: 'run-week', input: { runId } }),
    ),
  )
  .build()
