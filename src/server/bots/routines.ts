import { and, desc, eq, inArray } from 'drizzle-orm'

import { dueFire, validateSchedule } from '../automations/schedule'
import type pg from 'pg'

import { inTransaction, type Database, type PooledDatabase } from '../db'
import { botRoutineRuns, botRoutines, bots } from '../db/schema'
import type { RoutineDestination } from './routine-delivery'
import { BotNotFoundError, listBots } from './store'

/** Runs shown under each routine. */
const RUNS_SHOWN = 5
/** The longest instruction a routine keeps; a message to a bot takes up to 8000 characters. */
export const INSTRUCTION_MAX = 2000

/** A routine that cannot be saved or run as asked; the message says why. */
export class RoutineError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RoutineError'
  }
}

export type RoutineInput = {
  instruction: string
  schedule: string
  timezone: string
  /** Where each run's answer is sent besides the panel. */
  destinations?: RoutineDestination[]
}
export type RoutineChange = Partial<RoutineInput> & { enabled?: boolean }
export type RoutineRunTrigger = 'schedule' | 'test'

/**
 * Stores the job of a run through `client`, inside the transaction that writes the run, so a run is
 * never left waiting for a job that was not stored.
 */
export type EnqueueRun = (client: pg.PoolClient, runId: string) => Promise<unknown>

function check(change: RoutineChange, current?: RoutineInput) {
  if (change.instruction !== undefined) {
    const instruction = change.instruction.trim()
    if (!instruction) throw new RoutineError('A routine needs an instruction')
    if (instruction.length > INSTRUCTION_MAX) {
      throw new RoutineError(`An instruction has at most ${INSTRUCTION_MAX} characters`)
    }
  }
  const schedule = change.schedule ?? current?.schedule
  const timezone = change.timezone ?? current?.timezone
  if (schedule !== undefined && timezone !== undefined) {
    const problem = validateSchedule(schedule, timezone)
    if (problem) throw new RoutineError(problem.replace('An automation', 'A routine'))
  }
}

async function botOf(db: Database, projectId: string, handle: string) {
  // Listing creates the preset team the first time, so a routine can go to any of its bots.
  const bot = (await listBots(db, projectId)).find((b) => b.handle === handle)
  if (!bot) throw new BotNotFoundError(projectId, handle)
  return bot
}

/** The routine with this id, when it belongs to the named bot of the project. */
async function routineOf(db: Database, projectId: string, handle: string, routineId: string) {
  const [row] = await db
    .select({ routine: botRoutines })
    .from(botRoutines)
    .innerJoin(bots, eq(bots.id, botRoutines.botId))
    .where(
      and(eq(botRoutines.id, routineId), eq(bots.projectId, projectId), eq(bots.handle, handle)),
    )
  return row?.routine ?? null
}

/**
 * Gives a bot a routine. Its schedule starts counting from `now`, so saving never runs a fire time
 * that passed before the routine existed.
 */
export async function createRoutine(
  db: Database,
  projectId: string,
  handle: string,
  input: RoutineInput,
  now = new Date(),
) {
  check(input)
  const bot = await botOf(db, projectId, handle)
  const [row] = await db
    .insert(botRoutines)
    .values({
      botId: bot.id,
      instruction: input.instruction.trim(),
      schedule: input.schedule.trim(),
      timezone: input.timezone,
      destinations: input.destinations ?? [],
      lastFiredAt: now,
    })
    .returning()
  return row!
}

/** Changes a routine of the named bot; null when it has no routine with this id. */
export async function updateRoutine(
  db: Database,
  projectId: string,
  handle: string,
  routineId: string,
  change: RoutineChange,
  now = new Date(),
) {
  const current = await routineOf(db, projectId, handle, routineId)
  if (!current) return null
  check(change, current)
  const rescheduled = change.schedule !== undefined || change.timezone !== undefined
  const [row] = await db
    .update(botRoutines)
    .set({
      ...change,
      ...(change.instruction !== undefined ? { instruction: change.instruction.trim() } : {}),
      ...(change.schedule !== undefined ? { schedule: change.schedule.trim() } : {}),
      // A new schedule counts from now, like a new routine.
      ...(rescheduled ? { lastFiredAt: now } : {}),
    })
    .where(eq(botRoutines.id, routineId))
    .returning()
  return row ?? null
}

/** Deletes a routine of the named bot, with its runs; false when it has no routine with this id. */
export async function deleteRoutine(
  db: Database,
  projectId: string,
  handle: string,
  routineId: string,
) {
  const current = await routineOf(db, projectId, handle, routineId)
  if (!current) return false
  await db.delete(botRoutines).where(eq(botRoutines.id, routineId))
  return true
}

/** The routines of one bot, oldest first, each with its latest runs. */
export async function listRoutines(db: Database, projectId: string, handle: string) {
  const routines = await db
    .select({ routine: botRoutines })
    .from(botRoutines)
    .innerJoin(bots, eq(bots.id, botRoutines.botId))
    .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
    .orderBy(botRoutines.createdAt, botRoutines.id)
  if (routines.length === 0) return []
  const runs = await db
    .select()
    .from(botRoutineRuns)
    .where(
      inArray(
        botRoutineRuns.routineId,
        routines.map((r) => r.routine.id),
      ),
    )
    .orderBy(desc(botRoutineRuns.scheduledFor))
  return routines.map(({ routine }) => ({
    ...routine,
    runs: runs
      .filter((r) => r.routineId === routine.id)
      .slice(0, RUNS_SHOWN)
      .map((r) => ({ ...r, trigger: r.trigger as RoutineRunTrigger })),
  }))
}

/**
 * Queues a run of every enabled routine of an enabled bot whose schedule fired since its last
 * dispatch. A run is unique per routine and fire time, so two ticks never run it twice.
 */
export async function dispatchDueRoutines(
  db: PooledDatabase,
  enqueue: EnqueueRun,
  now = new Date(),
) {
  const due = await db
    .select({ routine: botRoutines })
    .from(botRoutines)
    .innerJoin(bots, eq(bots.id, botRoutines.botId))
    .where(and(eq(botRoutines.enabled, true), eq(bots.enabled, true)))
  for (const { routine } of due) {
    const fire = dueFire(
      routine.schedule,
      routine.timezone,
      routine.lastFiredAt ?? routine.createdAt,
      now,
    )
    if (!fire) continue
    await inTransaction(db, async (tx, client) => {
      const [run] = await tx
        .insert(botRoutineRuns)
        .values({ routineId: routine.id, scheduledFor: fire })
        .onConflictDoNothing()
        .returning()
      await tx.update(botRoutines).set({ lastFiredAt: fire }).where(eq(botRoutines.id, routine.id))
      if (run) await enqueue(client, run.id)
    })
  }
}

/**
 * Queues one run of a routine now, outside its schedule, so the owner sees what it does. Refused
 * while another run of the same routine waits or runs: each run calls a model.
 */
export async function testRoutine(
  db: PooledDatabase,
  projectId: string,
  handle: string,
  routineId: string,
  enqueue: EnqueueRun,
  now = new Date(),
): Promise<string> {
  const routine = await routineOf(db, projectId, handle, routineId)
  if (!routine) throw new RoutineError(`@${handle} has no routine ${routineId}`)
  return inTransaction(db, async (tx, client) => {
    const [busy] = await tx
      .select({ id: botRoutineRuns.id })
      .from(botRoutineRuns)
      .where(
        and(
          eq(botRoutineRuns.routineId, routineId),
          inArray(botRoutineRuns.state, ['queued', 'running']),
        ),
      )
    if (busy) throw new RoutineError('This routine is already running; wait for its result')
    const [run] = await tx
      .insert(botRoutineRuns)
      .values({ routineId, scheduledFor: now, trigger: 'test' })
      .returning()
    await enqueue(client, run!.id)
    return run!.id
  })
}
