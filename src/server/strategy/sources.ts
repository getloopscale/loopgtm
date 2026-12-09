import type { Heading } from '../db/schema'

export type SourcePage = {
  url: string
  status: number | null
  title: string | null
  description: string | null
  headings: Heading[]
  text: string
  contentHash: string
}

export type SearchResult = { url: string; title: string; snippet: string }
export type Stylesheet = { url: string; summary: string }

/** One numbered source. Only crawled pages have a content hash, which is what makes a document stale. */
export type Source = { ref: string; url: string; contentHash?: string }

export type SourcePack = {
  text: string
  sources: Source[]
  /** The text each source shows the model, by reference, to check what is quoted from it. */
  bodies: Map<string, string>
}

/** Enough for a site of a few dozen pages; a larger site is cut evenly, page by page. */
const DEFAULT_MAX_CHARS = 120_000

/**
 * The sources a document may cite, as the text the model reads: crawled pages (`P`), search results
 * (`S`) and stylesheets (`D`), each under its reference. A page that did not answer 200 says
 * nothing about the site and is left out.
 */
export function sourcePack(input: {
  pages: SourcePage[]
  search?: SearchResult[]
  styles?: Stylesheet[]
  maxChars?: number
}): SourcePack {
  const maxChars = input.maxChars ?? DEFAULT_MAX_CHARS
  const pages = input.pages.filter((p) => p.status === 200)
  const blocks: { source: Source; body: string }[] = [
    ...pages.map((p, i) => ({
      source: { ref: `P${i + 1}`, url: p.url, contentHash: p.contentHash },
      body: [
        p.title && `Title: ${p.title}`,
        p.description && `Description: ${p.description}`,
        p.headings.length > 0 &&
          `Headings: ${p.headings.map((h) => `${'#'.repeat(h.level)} ${h.text}`).join(' | ')}`,
        p.text && `Text: ${p.text}`,
      ]
        .filter(Boolean)
        .join('\n'),
    })),
    ...(input.search ?? []).map((r, i) => ({
      source: { ref: `S${i + 1}`, url: r.url },
      body: `Title: ${r.title}\nSnippet: ${r.snippet}`,
    })),
    ...(input.styles ?? []).map((s, i) => ({
      source: { ref: `D${i + 1}`, url: s.url },
      body: s.summary,
    })),
  ]
  const headers = blocks.map((b) => `[${b.source.ref}] ${b.source.url}\n`)
  const fixed = headers.reduce((n, h) => n + h.length + 2, 0)
  const perBlock = Math.max(0, Math.floor((maxChars - fixed) / Math.max(1, blocks.length)))
  const text = blocks
    .map((b, i) => `${headers[i]}${b.body.slice(0, perBlock)}`)
    .join('\n\n')
    .slice(0, maxChars)
  return {
    text,
    sources: blocks.map((b) => b.source),
    bodies: new Map(blocks.map((b) => [b.source.ref, b.body.slice(0, perBlock)])),
  }
}
