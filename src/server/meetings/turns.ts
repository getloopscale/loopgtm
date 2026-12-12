/**
 * Reads the stored turns of a meeting back: the ideas of round 2 under the ids the server gave them,
 * and the replies of round 3. Both the engine (for the next rounds) and the thread (for the page)
 * read them here, so an idea has one id everywhere. Turns stored before the meeting became a chat
 * (`statement`, `argument`, `summary`) are read too.
 */
import { z } from 'zod'

import type { meetingTurns } from '../db/schema'

export type StoredTurn = typeof meetingTurns.$inferSelect

const storedIdea = z.object({
  title: z.string(),
  pitch: z.string().default(''),
  baseline: z.object({ fact: z.string(), value: z.number() }).optional(),
  target: z.number().optional(),
})

const storedIdeas = z.object({ message: z.string().optional(), ideas: z.array(storedIdea) })

const storedCritiques = z.object({
  critiques: z.array(
    z.object({
      idea: z.string(),
      verdict: z.enum(['support', 'challenge']),
      message: z.string().optional(),
      argument: z.string().optional(),
    }),
  ),
})

const storedMessage = z.object({
  message: z.string().optional(),
  statement: z.string().optional(),
  summary: z.string().optional(),
})

/** One idea of round 2, as `<handle>-<n>`. */
export type StoredIdea = z.infer<typeof storedIdea> & { id: string; by: string; turn: StoredTurn }

/** One reply of round 3 to an idea. */
export type StoredReply = {
  idea: string
  verdict: 'support' | 'challenge'
  message: string
  by: string
  turn: StoredTurn
}

const done = (turns: readonly StoredTurn[], round: number) =>
  turns.filter((t) => t.round === round && t.state === 'done' && t.messageId === null)

/** The ideas of round 2 under the ids the server gave them: `<handle>-<n>`. */
export function ideasOf(turns: readonly StoredTurn[]): StoredIdea[] {
  return done(turns, 2).flatMap((turn) => {
    const parsed = storedIdeas.safeParse(turn.payload)
    return parsed.success
      ? parsed.data.ideas.map((idea, i) => ({
          ...idea,
          id: `${turn.handle}-${i + 1}`,
          by: turn.handle,
          turn,
        }))
      : []
  })
}

/** The message a turn of round 2 opened its ideas with. */
export function ideasMessageOf(turn: StoredTurn): string {
  const parsed = storedIdeas.safeParse(turn.payload)
  return parsed.success ? (parsed.data.message ?? '') : ''
}

/** The replies of round 3, each to one idea, in the order the turns were stored. */
export function repliesOf(turns: readonly StoredTurn[]): StoredReply[] {
  return done(turns, 3).flatMap((turn) => {
    const parsed = storedCritiques.safeParse(turn.payload)
    return parsed.success
      ? parsed.data.critiques.map((c) => ({
          idea: c.idea,
          verdict: c.verdict,
          message: c.message ?? c.argument ?? '',
          by: turn.handle,
          turn,
        }))
      : []
  })
}

/** The chat message of a reading, an answer or a closing turn. */
export function messageOf(turn: StoredTurn): string {
  const parsed = storedMessage.safeParse(turn.payload)
  if (!parsed.success) return turn.template ?? ''
  return parsed.data.message ?? parsed.data.statement ?? parsed.data.summary ?? turn.template ?? ''
}
