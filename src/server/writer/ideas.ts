export type ContentIdea = { section: string; question: string; plan: string | null }

/**
 * The article ideas of a content strategy document: each "Gap:" line is a buyer question, and the
 * "Plan:" line right after it, if any, says what to publish. The idea keeps its nearest heading.
 */
export function contentIdeas(markdown: string): ContentIdea[] {
  const ideas: ContentIdea[] = []
  let section = ''
  let open: ContentIdea | null = null
  for (const raw of markdown.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#{2,6}\s+(.*)$/.exec(line)
    if (heading) {
      section = heading[1]!.trim()
      open = null
      continue
    }
    if (line.startsWith('Gap:')) {
      open = { section, question: line.slice(4).trim(), plan: null }
      ideas.push(open)
      continue
    }
    if (line.startsWith('Plan:') && open && open.plan === null) {
      open.plan = line.slice(5).trim()
      open = null
      continue
    }
    open = null
  }
  return ideas
}
