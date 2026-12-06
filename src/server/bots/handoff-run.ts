import type { Database } from '../db'
import { askBot, type BotRun } from './conversation'
import type { HandOff } from './handoff'

/** Runs a queued hand-off: the task reaches the teammate as a message from the bot that handed it. */
export async function runHandOff(
  db: Database,
  job: HandOff,
  opts: { run?: BotRun; signal?: AbortSignal } = {},
) {
  return askBot(db, job.projectId, job.to, job.task, {
    channel: 'handoff',
    fromHandle: job.from,
    depth: job.depth,
    run: opts.run,
    signal: opts.signal,
  })
}
