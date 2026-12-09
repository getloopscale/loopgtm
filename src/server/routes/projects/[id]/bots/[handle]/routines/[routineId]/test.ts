import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { RoutineError, testRoutine } from '../../../../../../../bots/routines'
import { getDb } from '../../../../../../../db'
import { jobBackend } from '../../../../../../../db/job-backend'
import { queueRoutineRun } from '../../../../../../../bots/queue-routine-run'
import { ownerOnly } from '../../../../../../../panel/policy'

const params = z.object({ id: z.uuid(), handle: z.string().min(1).max(24), routineId: z.uuid() })

/** Runs a routine once now, outside its schedule, so the owner sees what it does. */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .handler(async ({ params }) => {
    try {
      const runId = await testRoutine(
        getDb(),
        params.id,
        params.handle,
        params.routineId,
        queueRoutineRun(jobBackend()),
      )
      return Response.json({ runId }, { status: 202 })
    } catch (error) {
      if (error instanceof RoutineError) {
        return Response.json({ error: 'routine_busy', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
