import type { Database } from '../db'
import { BotNotFoundError, listBots } from './store'

/** Hand-offs one chain may make: the owner asks A, A hands to B, B to C, C to D, and D stops. */
export const MAX_HANDOFFS = 3

/** A hand-off that cannot happen as asked; the bot reads the message and tells the owner. */
export class HandOffError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HandOffError'
  }
}

export type HandOff = {
  projectId: string
  from: string
  to: string
  task: string
  /** Hand-offs already made in the chain before this one. */
  depth: number
  /**
   * The task is a teammate's answer to an earlier hand-off, coming back to the bot that asked.
   * An answer is never sent back again, so two bots cannot bounce one task between them.
   */
  reply?: boolean
}

/**
 * Checks a hand-off from one bot to a teammate and queues it. The teammate runs it later, in its own
 * conversation, so the bot that handed it does not wait on a second model call.
 */
export async function handOff(
  db: Database,
  input: HandOff,
  enqueue: (job: HandOff) => Promise<unknown> | unknown,
) {
  if (input.depth >= MAX_HANDOFFS) {
    throw new HandOffError(
      `A chain of hand-offs has at most ${MAX_HANDOFFS} steps; this one is done. Answer the owner with what you have.`,
    )
  }
  if (input.to === input.from) throw new HandOffError('A bot cannot hand a task to itself')
  const team = await listBots(db, input.projectId)
  const target = team.find((b) => b.handle === input.to)
  if (!target) throw new BotNotFoundError(input.projectId, input.to)
  if (!target.enabled) throw new HandOffError(`@${input.to} is turned off`)
  const job = { ...input, depth: input.depth + 1 }
  await enqueue(job)
  return job
}
