import type { Source } from './sources'

const REF = /\[([PSD]\d+)\]/g
/** Lines that state no fact: a recommendation, or what the sources do not say. */
const EXEMPT = /^\s*(?:[-*]\s+|\d+\.\s+)?(?:\*\*)?(?:Plan|Gap):/i
const STRUCTURE = /^\s*(?:#{1,6}\s|\|?\s*:?-{3,}|>?\s*$|---\s*$)/

/**
 * Every line that states something must cite a source, and every source it cites must exist. Returns
 * one sentence per problem, written for the model to fix, or nothing when the document passes.
 */
export function checkCitations(markdown: string, refs: ReadonlySet<string>): string[] {
  const problems: string[] = []
  let content = 0
  markdown.split('\n').forEach((line, i) => {
    if (STRUCTURE.test(line) || line.trim() === '') return
    content++
    const cited = [...line.matchAll(REF)].map((m) => m[1]!)
    for (const ref of cited) {
      if (!refs.has(ref))
        problems.push(`Line ${i + 1} cites ${ref}, which is not one of the sources`)
    }
    if (cited.length === 0 && !EXEMPT.test(line) && !isTableHeader(markdown, i)) {
      problems.push(`Line ${i + 1} makes a claim without a source: "${line.trim().slice(0, 80)}"`)
    }
  })
  if (content === 0) return ['The document has no content']
  return problems
}

/** A table's first row names the columns and states nothing. */
function isTableHeader(markdown: string, index: number): boolean {
  const lines = markdown.split('\n')
  return (
    (lines[index] ?? '').trim().startsWith('|') && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1] ?? '')
  )
}

/** Turns `[P3]` into a link to the page it names, and lists the sources the document cites. */
export function linkCitations(
  markdown: string,
  sources: Source[],
): { markdown: string; cited: Source[] } {
  const byRef = new Map(sources.map((s) => [s.ref, s]))
  const cited = new Map<string, Source>()
  const linked = markdown.replace(REF, (whole, ref: string) => {
    const source = byRef.get(ref)
    if (!source) return whole
    cited.set(ref, source)
    return `[[${ref}]](${source.url})`
  })
  const order = sources.filter((s) => cited.has(s.ref))
  return { markdown: linked, cited: order }
}
