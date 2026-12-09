import { and, eq } from 'drizzle-orm'

import type { Database } from '../db'
import type { BotMemory } from '../memory/bot-memory'
import { botMemory } from '../memory/default'
import { botRoutineRuns, botRoutines, bots } from '../db/schema'
import { askBot, routineThread, type BotRun } from './conversation'

/**
 * Runs one queued run: the instruction goes to the bot as a message on the routine's own thread,
 * and the answer is kept in the run and in that thread, which the owner's conversation shows. A failure is recorded, not thrown:
 * the run called a model, and running it again is the owner's call.
 */
export async function runRoutine(
  db: Database,
  runId: string,
  opts: { run?: BotRun; signal?: AbortSignal; memory?: BotMemory } = {},
) {
  const [claimed] = await db
    .update(botRoutineRuns)
    .set({ state: 'running', startedAt: new Date() })
    .where(and(eq(botRoutineRuns.id, runId), eq(botRoutineRuns.state, 'queued')))
    .returning()
  if (!claimed) return
  try {
    const [row] = await db
      .select({ routine: botRoutines, bot: bots })
      .from(botRoutines)
      .innerJoin(bots, eq(bots.id, botRoutines.botId))
      .where(eq(botRoutines.id, claimed.routineId))
    if (!row) throw new Error('The routine was deleted')
    const memory = opts.memory ?? botMemory()
    const result = await askBot(db, row.bot.projectId, row.bot.handle, row.routine.instruction, {
      channel: 'routine',
      thread: routineThread(row.routine.id),
      run: opts.run,
      signal: opts.signal,
      memory,
    })
    await memory.noteReported(row.bot.id, linksIn(result))
    await db
      .update(botRoutineRuns)
      .set({ state: 'done', result, finishedAt: new Date() })
      .where(eq(botRoutineRuns.id, runId))
  } catch (error) {
    await db
      .update(botRoutineRuns)
      .set({
        state: 'failed',
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date(),
      })
      .where(eq(botRoutineRuns.id, runId))
  }
}

/** The web addresses an answer cites, in order: what a routine reported, as the next run reads it. */
export function linksIn(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>()\[\]"'`]+/g) ?? []
  return [...new Set(found.map((url) => url.replace(/[.,;:!?]+$/, '')))]
}
