/** A source the article may cite, under the reference the model sees (P1, S2). */
export type ArticleSource = { ref: string; url: string; title: string }

const REF = /\[([PS]\d+)\]/g

/**
 * Turns the reference marks the model writes into numbered links, numbered in the order the text
 * first cites each source, and returns the cited sources in that order. Uncited sources are dropped.
 */
export function numberCitations(markdown: string, sources: ArticleSource[]) {
  const byRef = new Map(sources.map((s) => [s.ref, s]))
  const order: ArticleSource[] = []
  const out = markdown.replace(REF, (mark, ref: string) => {
    const source = byRef.get(ref)
    if (!source) return mark
    let n = order.indexOf(source) + 1
    if (n === 0) {
      order.push(source)
      n = order.length
    }
    return `[[${n}]](${source.url})`
  })
  return { markdown: out, sources: order.map(({ title, url }) => ({ title, url })) }
}

const MAX_SLUG = 80

/** A URL path segment from a title: lowercase ASCII words joined by hyphens. */
export function slugify(title: string): string {
  const words = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
  let slug = ''
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word
    if (next.length > MAX_SLUG) break
    slug = next
  }
  return slug
}
