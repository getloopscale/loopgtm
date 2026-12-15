import { z } from 'zod'

/**
 * The story a post, an article or a video tells, as its writer states it. Every field is required:
 * a text whose writer cannot name the reader, the pain or the proof has no story yet.
 */
export const storySchema = z.object({
  reader: z
    .string()
    .trim()
    .min(3)
    .max(200)
    .describe('Who it is for: one kind of person, in the situation they are in.'),
  pain: z
    .string()
    .trim()
    .min(10)
    .max(300)
    .describe('What bothers the reader today, in words they would say themselves.'),
  turn: z
    .string()
    .trim()
    .min(10)
    .max(300)
    .describe('What becomes different for the reader, and what makes it possible.'),
  proof: z
    .string()
    .trim()
    .min(10)
    .max(400)
    .describe('The real fact, number, screen or step that shows the turn is true.'),
  source: z
    .string()
    .trim()
    .min(3)
    .max(300)
    .describe(
      'Where the proof comes from: the address of a page, the name of a document, the release, or "the owner, in this conversation".',
    ),
  offer: z
    .string()
    .trim()
    .min(3)
    .max(200)
    .describe(
      'The one next step the reader is asked to take, or "none" when the piece only teaches.',
    ),
})

export type Story = z.infer<typeof storySchema>

/** The story a card or a script carries, or undefined for one written before stories existed. */
export function storyOf(value: unknown): Story | undefined {
  const parsed = storySchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
