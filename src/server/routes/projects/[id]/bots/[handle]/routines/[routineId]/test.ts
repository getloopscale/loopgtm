import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { RoutineError, testRoutine } from '../../../../../../../bots/routines'
import { getDb } from '../../../../../../../db'
import { ownerOnly } from '../../../../../../../panel/policy'

const params = z.object({ id: z.uuid(), handle: z.string().min(1).max(24), routineId: z.uuid() })

/** Runs a routine once now, outside its schedule, so the owner sees what it does. */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .handler(async ({ params, ctx }) => {
    try {
      const runId = await testRoutine(getDb(), params.id, params.handle, params.routineId, (id) => {
        ctx.queue.enqueue('run-routine', { runId: id }, { idempotencyKey: `run-routine:${id}` })
      })
      return Response.json({ runId }, { status: 202 })
    } catch (error) {
      if (error instanceof RoutineError) {
        return Response.json({ error: 'routine_busy', message: error.message }, { status: 409 })
      }
      throw error
    }
  })
  .build()
