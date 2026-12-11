import type { Database } from '../db'
import { askBot, type BotRun } from './conversation'
import { handOff, HandOffError, type HandOff } from './handoff'
import { BotNotFoundError } from './store'

/** The longest answer sent back; a message to a bot takes up to 8000 characters. */
export const ANSWER_MAX = 7000

/** The message that carries a teammate's answer back to the bot that handed it the task. */
export function answerMessage(job: Pick<HandOff, 'to' | 'task'>, answer: string): string {
  const task = job.task.length > 200 ? `${job.task.slice(0, 200)}...` : job.task
  const text =
    answer.length > ANSWER_MAX ? `${answer.slice(0, ANSWER_MAX)}\n\n[answer cut here]` : answer
  return `@${job.to} answered the task you handed it ("${task}"):\n\n${text}`
}

/**
 * Runs a queued hand-off: the task reaches the teammate as a message from the bot that handed it.
 * The teammate's answer then goes back to that bot as a hand-off of its own, so it can use the
 * answer (queue the post, tell the owner). It does not go back when the chain is at its limit, when
 * the bot that asked is off or gone, or when the task was itself an answer.
 */
export async function runHandOff(
  db: Database,
  job: HandOff,
  opts: {
    run?: BotRun
    signal?: AbortSignal
    /** Queues the answer for the bot that asked; without it, the answer stays in this conversation. */
    enqueue?: (job: HandOff) => Promise<unknown> | unknown
  } = {},
) {
  const answer = await askBot(db, job.projectId, job.to, job.task, {
    channel: 'handoff',
    fromHandle: job.from,
    depth: job.depth,
    run: opts.run,
    signal: opts.signal,
  })
  if (job.reply || !opts.enqueue || !answer.trim()) return answer
  try {
    await handOff(
      db,
      {
        projectId: job.projectId,
        from: job.to,
        to: job.from,
        task: answerMessage(job, answer),
        depth: job.depth,
        reply: true,
      },
      opts.enqueue,
    )
  } catch (error) {
    // The answer is still in the teammate's conversation on the Bots page.
    if (!(error instanceof HandOffError || error instanceof BotNotFoundError)) throw error
  }
  return answer
}
