import { z } from 'zod'

import { storySchema } from '../../shared/story'
import { checkCitations } from '../strategy/citations'
import { checkFigures, figureSchema, withoutFigureMarks } from './figures'
import { checkOneLanguage, checkReaderText } from './reader-text'
import { articleTopicsSchema, type SiteTopic } from './topics'
import type { CoverChoice } from './write-article'

/**
 * What the writer submits for one article. The cover field depends on the brand kit: with symbols
 * the writer picks a `symbol` from them; without any it describes a picture in `coverPrompt` and
 * `coverAlt`. A field that does not apply is left out, so the model is never asked for it.
 */
export function articleResultSchema(input: {
  refs: ReadonlySet<string>
  sourceBodies: ReadonlyMap<string, string>
  topics: readonly SiteTopic[]
  symbols: readonly CoverChoice[]
}) {
  // Required only when the site lists topics; otherwise the writer is not asked and sends none.
  const topics: z.ZodType<string[] | undefined> = input.topics.length
    ? articleTopicsSchema(input.topics)
    : z.array(z.string()).max(0).optional()
  const article = {
    title: z.string().min(10).max(110),
    description: z.string().min(50).max(200),
    markdown: z.string().min(1),
    figures: z.array(figureSchema).max(8),
    topics,
    story: storySchema,
  }
  const [first, ...rest] = input.symbols.map((s) => s.name)
  const shape = first
    ? { ...article, symbol: z.enum([first, ...rest]) }
    : {
        ...article,
        coverPrompt: z.string().min(10).max(600),
        coverAlt: z.string().min(5).max(200),
      }
  return z.object(shape).superRefine((value, ctx) => {
    for (const issue of checkCitations(withoutFigureMarks(value.markdown), input.refs)) {
      ctx.addIssue({ code: 'custom', path: ['markdown'], message: issue })
    }
    for (const issue of checkFigures(value.markdown, value.figures, input.sourceBodies)) {
      ctx.addIssue({ code: 'custom', path: ['figures'], message: issue })
    }
    for (const issue of [...checkReaderText(value.markdown), ...checkOneLanguage(value.markdown)]) {
      ctx.addIssue({ code: 'custom', path: ['markdown'], message: issue })
    }
  })
}
