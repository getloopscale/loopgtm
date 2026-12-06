import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../db'
import { jobBackend } from '../db/job-backend'
import { handOff, HandOffError } from './handoff'
import { createRoutine, INSTRUCTION_MAX, listRoutines, RoutineError } from './routines'
import { BotNotFoundError, type Bot } from './store'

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

/**
 * The tool a bot uses to hand a task to a teammate. `depth` is the number of hand-offs already
 * made in the chain this turn belongs to; the teammate's turn starts one higher.
 */
export function handOffTool(bot: Pick<Bot, 'projectId' | 'handle'>, depth: number) {
  return tool('hand_off')
    .describe(
      'Hand a task to a teammate when the work is theirs, such as a post for @quill or numbers for @gauge. Write the task so it stands alone: what to do, for which story or page, and what you found. The teammate answers in its own conversation on the Bots page; you do not get the answer back.',
    )
    .input(
      z.object({
        to: z.string().describe('The handle of the teammate, without @.'),
        task: z.string().min(1).max(INSTRUCTION_MAX).describe('What the teammate should do.'),
      }),
    )
    .execute(async ({ to, task }) => {
      const handle = to.replace(/^@/, '')
      try {
        await handOff(
          getDb(),
          { projectId: bot.projectId, from: bot.handle, to: handle, task, depth },
          (job) => jobBackend().enqueue({ name: 'bot-handoff', input: job }),
        )
        return `Handed to @${handle}. Its answer will show in its conversation on the Bots page.`
      } catch (error) {
        if (error instanceof HandOffError || error instanceof BotNotFoundError) {
          return `Not handed: ${error.message}`
        }
        throw error
      }
    })
    .build()
}
