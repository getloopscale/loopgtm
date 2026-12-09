import { route } from 'loopzero/server/define'
import { z } from 'zod'

import {
  deleteRoutine,
  INSTRUCTION_MAX,
  RoutineError,
  updateRoutine,
} from '../../../../../../bots/routines'
import { routineDestinationsSchema } from '../../../../../../bots/routine-delivery'
import { getDb } from '../../../../../../db'
import { ownerOnly } from '../../../../../../panel/policy'

const params = z.object({ id: z.uuid(), handle: z.string().min(1).max(24), routineId: z.uuid() })

const notFound = ({ handle, routineId }: { handle: string; routineId: string }) =>
  Response.json(
    { error: 'not_found', message: `@${handle} has no routine ${routineId}` },
    { status: 404 },
  )

/** Changes a routine: its instruction, its schedule, or whether it runs. */
export const PATCH = route()
  .policy(ownerOnly)
  .params(params)
  .body(
    z.object({
      instruction: z.string().trim().min(1).max(INSTRUCTION_MAX).optional(),
      schedule: z.string().trim().min(1).max(100).optional(),
      timezone: z.string().min(1).max(60).optional(),
      enabled: z.boolean().optional(),
      destinations: routineDestinationsSchema.optional(),
    }),
  )
  .handler(async ({ params, body }) => {
    try {
      const routine = await updateRoutine(getDb(), params.id, params.handle, params.routineId, body)
      return routine ?? notFound(params)
    } catch (error) {
      if (error instanceof RoutineError) {
        return Response.json({ error: 'invalid_routine', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()

/** Deletes a routine and its runs. */
export const DELETE = route()
  .policy(ownerOnly)
  .params(params)
  .handler(async ({ params }) => {
    const deleted = await deleteRoutine(getDb(), params.id, params.handle, params.routineId)
    return deleted ? { deleted: true } : notFound(params)
  })
  .build()
