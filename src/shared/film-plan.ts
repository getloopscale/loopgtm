import { z } from 'zod'

import { storySchema } from './story'

/**
 * The copywriting frameworks a promo film is built on. Each concept the planner writes uses a
 * different one, so the judge compares three real alternatives instead of one idea three times.
 */
export const FILM_FRAMEWORKS = [
  'problem-agitate-solve',
  'before-after-bridge',
  'old-game-new-game',
  'hook-story-offer',
  'series-episode',
] as const

export const filmConceptSchema = z.object({
  framework: z.enum(FILM_FRAMEWORKS),
  trend: z
    .string()
    .min(3)
    .max(160)
    .describe('The trend of the brief this concept rides, by its name there, or "none".'),
  hooks: z
    .array(z.string().trim().min(5).max(120))
    .length(3)
    .describe(
      'Three different opening lines for the first 3 seconds, in the language of the film: about a person and a conflict, never about a feature.',
    ),
  beats: z
    .array(z.string().trim().min(5).max(300))
    .min(4)
    .max(8)
    .describe('The film beat by beat, each with its seconds, ending on the call to action.'),
  voiceover: z
    .array(z.string().trim().min(5).max(180))
    .min(2)
    .max(8)
    .describe(
      'What the narrator says after the hook, in the language of the film: one line for each beat after the first, in order, the last one saying the call to action. The hook itself is spoken as written.',
    ),
  story: storySchema,
})

export type FilmConcept = z.infer<typeof filmConceptSchema>

export const filmConceptsSchema = z.object({
  concepts: z.array(filmConceptSchema).length(3),
})

const score = z.number().int().min(1).max(5)

export const conceptScoresSchema = z.object({
  scores: z
    .array(
      z.object({
        concept: z.number().int().min(1).max(3),
        hook: score.describe('Would a stranger stop scrolling on the best hook in 3 seconds?'),
        distinct: score.describe(
          'Does it say something the overused lines of the brief do not? 1 when it repeats one.',
        ),
        trend: score.describe('Does it ride a trend of the brief that the product truly fits?'),
        proof: score.describe('Can every claim be shown on a real screen of the product?'),
        offer: score.describe('Does it end on one clear next step, the call to action given?'),
        bestHook: z.number().int().min(1).max(3),
        note: z.string().max(300),
      }),
    )
    .length(3),
})

export type ConceptScores = z.infer<typeof conceptScoresSchema>

/** The concept a film is directed from, with the hook the judge picked and why. */
export type FilmPlan = {
  concept: FilmConcept
  hook: string
  /** The judge's score for the hook, out of 5. */
  hookScore: number
  /** The judge's total for the concept, out of 25. */
  score: number
  note: string
}
