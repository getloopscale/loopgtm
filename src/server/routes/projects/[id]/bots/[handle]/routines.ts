import { route } from 'loopzero/server/define'
import { z } from 'zod'

import {
  createRoutine,
  INSTRUCTION_MAX,
  listRoutines,
  RoutineError,
} from '../../../../../bots/routines'
import { routineDestinationsSchema } from '../../../../../bots/routine-delivery'
import { BotNotFoundError } from '../../../../../bots/store'
import { getDb } from '../../../../../db'
import { ownerOnly, viewProject } from '../../../../../panel/policy'

const params = z.object({ id: z.uuid(), handle: z.string().min(1).max(24) })

/** The routines of one bot, each with its latest runs. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({
    routines: await listRoutines(getDb(), params.id, params.handle),
  }))
  .build()

/** Gives a bot a routine. Owner only: every run calls a model. */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .body(
    z.object({
      instruction: z.string().trim().min(1).max(INSTRUCTION_MAX),
      schedule: z.string().trim().min(1).max(100),
      timezone: z.string().min(1).max(60).default('UTC'),
      destinations: routineDestinationsSchema.optional(),
    }),
  )
  .handler(async ({ params, body }) => {
    try {
      const routine = await createRoutine(getDb(), params.id, params.handle, body)
      return Response.json(routine, { status: 201 })
    } catch (error) {
      if (error instanceof BotNotFoundError) {
        return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
      }
      if (error instanceof RoutineError) {
        return Response.json({ error: 'invalid_routine', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
