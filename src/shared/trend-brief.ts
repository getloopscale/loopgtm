import { z } from 'zod'

/** What the trend check read in a product's field (server/trends/brief.ts). */
const evidenceSchema = z.object({
  url: z
    .string()
    .url()
    .describe('The address of a post or story from the signals, as written there.'),
  signal: z
    .string()
    .min(3)
    .max(200)
    .describe(
      'What it shows: the counts or the rank the signals give, with no number of your own.',
    ),
})

export const trendBriefSchema = z.object({
  trends: z
    .array(
      z.object({
        name: z.string().min(3).max(120).describe('The trend in a few words.'),
        spreading: z
          .string()
          .min(10)
          .max(400)
          .describe('What people post and share about it now, and the format that carries it.'),
        evidence: z.array(evidenceSchema).min(2).max(6),
        vocabulary: z
          .array(z.string().min(2).max(120))
          .max(6)
          .describe('Phrases people use that a hook could borrow, quoted from the signals.'),
        fit: z
          .string()
          .min(3)
          .max(400)
          .describe(
            'How the product honestly connects to it, from the product document, or "no fit" when it does not.',
          ),
      }),
    )
    .min(1)
    .max(6),
  saturated: z
    .array(z.string().min(3).max(200))
    .max(8)
    .describe('Lines and angles so many accounts already use that one more sounds like everyone.'),
  skepticism: z
    .array(z.string().min(3).max(300))
    .max(6)
    .describe('What people mock or distrust about the field now, which a film must not walk into.'),
})

export type TrendBrief = z.infer<typeof trendBriefSchema>
