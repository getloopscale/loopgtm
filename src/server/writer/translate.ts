import { z } from 'zod'

import { runForResult } from '../models/run'
import { imagePathsOf } from './figures'
import type { ArticleDraft } from './write-article'

const LINK = /\]\((https?:\/\/[^)\s]+)\)/g
const linksOf = (md: string) =>
  [...md.matchAll(LINK)]
    .map((m) => m[1])
    .sort()
    .join(' ')

const TRANSLATOR_SYSTEM =
  'You translate a blog article from English to Brazilian Portuguese (pt-BR, never European Portuguese). Keep the Markdown, every link, every image path and every [[n]] mark exactly as they are; translate the alt text of each image and its caption. Plain, natural words; no em dashes. Finish by calling submit_result with title, description, body and coverAlt translated.'

/**
 * The Portuguese version of an article. The model must keep every link, since each one is a cited
 * source, and every image in its place, since each one is a figure; a version that changes either
 * goes back to it.
 */
export async function translateArticle(
  draft: ArticleDraft,
  options: { projectId: string; signal?: AbortSignal },
): Promise<ArticleDraft> {
  const schema = z
    .object({
      title: z.string().min(5),
      description: z.string().min(20),
      body: z.string().min(1),
      coverAlt: z.string().min(5),
    })
    .superRefine((value, ctx) => {
      if (linksOf(value.body) !== linksOf(draft.body)) {
        ctx.addIssue({
          code: 'custom',
          path: ['body'],
          message:
            'Keep every link exactly as it is, in the same places: each one is a cited source',
        })
      }
      if (imagePathsOf(value.body).join(' ') !== imagePathsOf(draft.body).join(' ')) {
        ctx.addIssue({
          code: 'custom',
          path: ['body'],
          message: 'Keep every image and its path exactly where it is: each one is a figure',
        })
      }
    })
  const run = await runForResult({
    name: 'translator',
    ledger: { agent: 'writer', projectId: options.projectId },
    system: TRANSLATOR_SYSTEM,
    message: JSON.stringify(draft satisfies ArticleDraft),
    schema,
    signal: options.signal,
    maxIterations: 8,
  })
  return run.result
}
