import { linkCitations } from './citations'
import { documentKind, type DocumentKind } from './kinds'
import type { SourcePack } from './sources'
import { languageName } from '../team/language'
import type { ProjectLanguage } from '../team/store'

/** How a document gets written: one model run that returns markdown already checked for citations. */
export type Generate = (prompt: {
  system: string
  message: string
  refs: ReadonlySet<string>
}) => Promise<{ markdown: string; model: string; cost: number }>

export type WrittenDocument = {
  kind: DocumentKind
  content: string
  sources: { ref: string; url: string }[]
  /** The content hash of each cited page when the document was written. */
  sourceHashes: Record<string, string>
  model: string
  cost: number
}

/** The strategy writer's instructions, writing in the project's language. */
export const strategySystem = (
  language: ProjectLanguage = 'en',
) => `You are the strategy writer of LoopGTM, an AI marketing team for one company.
You write one document at a time in Markdown, in ${languageName(language)}, for the company's owner.

Rules:
- Use only the numbered sources you are given. Never state a fact that no source supports.
- End every line that states a fact with the reference of its source, like [P3] or [S1]. A line can cite several.
- A recommendation is a line starting with "Plan:". What the sources do not say is a line starting with "Gap:". These two need no reference.
- Headings and table header rows need no reference; every other table row does.
- Be concrete and short. No filler, no marketing adjectives the sources do not use.
- Finish by calling submit_result with the whole document in "markdown".`

/** Writes one strategy document from a source pack. */
export async function writeDocument(input: {
  kind: DocumentKind
  pack: SourcePack
  generate: Generate
  language?: ProjectLanguage
}): Promise<WrittenDocument> {
  const spec = documentKind(input.kind)
  const message = [
    `Write the "${spec.title}" document.`,
    `It covers: ${spec.brief}`,
    `Start with "# ${spec.title}".`,
    '',
    'Sources:',
    '',
    input.pack.text,
  ].join('\n')
  const refs = new Set(input.pack.sources.map((s) => s.ref))
  const result = await input.generate({ system: strategySystem(input.language), message, refs })
  const linked = linkCitations(result.markdown, input.pack.sources)
  return {
    kind: input.kind,
    content: linked.markdown,
    sources: linked.cited.map(({ ref, url }) => ({ ref, url })),
    sourceHashes: Object.fromEntries(
      linked.cited.filter((s) => s.contentHash).map((s) => [s.url, s.contentHash!]),
    ),
    model: result.model,
    cost: result.cost,
  }
}
