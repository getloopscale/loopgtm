import { z } from 'zod'

import { runForResult } from '../models/run'
import { checkCitations } from './citations'
import type { Generate } from './writer'

/** The real `Generate`: one agent run whose result is refused until every claim cites a source. */
export const modelGenerate: Generate = (prompt) => generateMarkdown(prompt)

export async function generateMarkdown(
  { system, message, refs }: Parameters<Generate>[0],
  signal?: AbortSignal,
): ReturnType<Generate> {
  const schema = z.object({ markdown: z.string().min(1) }).superRefine((value, ctx) => {
    for (const issue of checkCitations(value.markdown, refs)) {
      ctx.addIssue({ code: 'custom', path: ['markdown'], message: issue })
    }
  })
  const run = await runForResult({ name: 'strategy', system, message, schema, signal })
  return { markdown: run.result.markdown, model: run.model, cost: run.cost }
}
