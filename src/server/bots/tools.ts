import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../db'
import { createRoutine, INSTRUCTION_MAX, listRoutines, RoutineError } from './routines'
import type { Bot } from './store'

/**
 * The tools a bot uses to keep its own routines, bound to the bot: a routine it saves is always its
 * own, on its own project, whatever the model writes.
 */
export function routineTools(bot: Pick<Bot, 'projectId' | 'handle'>) {
  const schedule = tool('schedule_routine')
    .describe(
      'Save a routine: an instruction you run by yourself on a schedule, as if the owner sent it. Use it when the owner asks for something every day, every week or at set times. At most once an hour. Its answers show in this conversation.',
    )
    .input(
      z.object({
        instruction: z
          .string()
          .min(1)
          .max(INSTRUCTION_MAX)
          .describe('What to do each time, written as the owner would ask it.'),
        schedule: z
          .string()
          .describe(
            'A five field cron expression in the time zone below, such as "0 9 * * 1-5" for weekdays at 9:00.',
          ),
        timezone: z
          .string()
          .describe(
            'The IANA time zone of the owner, such as "America/Sao_Paulo". Ask when unknown.',
          ),
      }),
    )
    .execute(async (input) => {
      try {
        const routine = await createRoutine(getDb(), bot.projectId, bot.handle, input)
        return `Saved routine ${routine.id}: cron "${routine.schedule}" in ${routine.timezone}. The owner can test, pause or delete it on the Bots page.`
      } catch (error) {
        if (error instanceof RoutineError) return `Not saved: ${error.message}`
        throw error
      }
    })
    .build()

  const list = tool('list_routines')
    .describe(
      'List your routines: each instruction, its schedule, whether it is on, and its last run.',
    )
    .input(z.object({}))
    .execute(async () => {
      const routines = await listRoutines(getDb(), bot.projectId, bot.handle)
      if (routines.length === 0) return 'You have no routines.'
      return JSON.stringify(
        routines.map((r) => ({
          id: r.id,
          instruction: r.instruction,
          schedule: r.schedule,
          timezone: r.timezone,
          enabled: r.enabled,
          lastRun: r.runs[0] ? { state: r.runs[0].state, at: r.runs[0].scheduledFor } : null,
        })),
      )
    })
    .build()

  return [schedule, list]
}
