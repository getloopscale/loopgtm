import { DOCUMENT_KINDS, type DocumentKind } from './kinds'
import { sourcePack, type SearchResult, type SourcePage, type Stylesheet } from './sources'
import { writeDocument, type Generate, type WrittenDocument } from './writer'
import type { ProjectLanguage } from '../team/store'

export type DocumentOutcome =
  | ({ state: 'ready'; error?: undefined } & WrittenDocument)
  | { kind: DocumentKind; state: 'failed' | 'blocked'; error: string }

type Search = (query: string, maxResults: number) => Promise<SearchResult[]>

/** Results per query; a few queries of this many cover the products a buyer compares. */
const RESULTS_PER_QUERY = 8

/**
 * What a buyer types when they look for this product's kind of tool. The queries describe what it
 * does and leave the brand out: a bare name like "loopscale alternatives" returned a DeFi project of
 * the same name on 2026-12-03.
 */
export function competitorQueries(siteUrl: string, pages: SourcePage[]): string[] {
  const home = pages.find((p) => p.url === siteUrl) ?? pages[0]
  const label = new URL(siteUrl).hostname.replace(/^www\./, '').split('.')[0]!
  // The name as the site writes it: before the separator of the home title, or the domain without
  // the prefixes products put in front of a taken name (getloopscale.com is LoopScale).
  const brands = [
    home?.title?.split(/\s[:|\-]\s|:\s/)[0]?.trim(),
    label.replace(/^(?:get|try|use|join|go)(?=[a-z]{3})/, ''),
    label,
  ].filter((b): b is string => Boolean(b))
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const leadingBrand = new RegExp(
    `^\\s*(?:${brands.map(escape).join('|')})\\s*(?::|\\||-|\\bis\\b|\\bare\\b)?\\s*`,
    'i',
  )
  const withoutBrand = (text: string) =>
    text
      .replace(leadingBrand, '')
      .replace(/[.!?]+$/, '')
      .trim()
  const headline = withoutBrand(home?.headings.find((h) => h.level === 1)?.text ?? '')
  const title = withoutBrand(home?.title ?? '')
  const firstSentence = withoutBrand((home?.description ?? '').split(/(?<=[.!?])\s/)[0] ?? '')
  return [headline, headline && `${headline} alternatives`, title, firstSentence].filter(
    (q, i, all) => q.length > 0 && all.indexOf(q) === i,
  )
}

async function searchResults(search: Search, queries: string[]): Promise<SearchResult[]> {
  const seen = new Set<string>()
  const results: SearchResult[] = []
  for (const query of queries) {
    for (const r of await search(query, RESULTS_PER_QUERY)) {
      if (seen.has(r.url)) continue
      seen.add(r.url)
      results.push(r)
    }
  }
  return results
}

/**
 * Writes the strategy documents asked for, one after another, and saves each outcome as soon as it
 * is known. A document whose source is not configured is blocked with the reason; one whose run
 * fails is recorded as failed; neither stops the others.
 */
export async function writeDocuments(input: {
  siteUrl: string
  pages: SourcePage[]
  kinds?: readonly DocumentKind[]
  search: { adapter?: Search; offReason?: string }
  styles: () => Promise<Stylesheet[]>
  generate: Generate
  /** The project's language; the documents are written in it. */
  language?: ProjectLanguage
  save: (outcome: DocumentOutcome) => Promise<void>
  /** Called before each document, so a long job keeps its lease. */
  beforeEach?: (kind: DocumentKind) => Promise<void>
}): Promise<void> {
  const kinds = input.kinds ?? DOCUMENT_KINDS.map((k) => k.kind)
  for (const kind of kinds) {
    await input.beforeEach?.(kind)
    const spec = DOCUMENT_KINDS.find((k) => k.kind === kind)!
    const needs: readonly string[] = spec.needs
    try {
      let search: SearchResult[] | undefined
      if (needs.includes('search')) {
        if (!input.search.adapter) {
          await input.save({
            kind,
            state: 'blocked',
            error: `needs a web search provider: ${input.search.offReason ?? 'none is configured'}`,
          })
          continue
        }
        search = await searchResults(
          input.search.adapter,
          competitorQueries(input.siteUrl, input.pages),
        )
      }
      const styles = needs.includes('styles') ? await input.styles() : undefined
      const pack = sourcePack({ pages: input.pages, search, styles })
      const doc = await writeDocument({
        kind,
        pack,
        generate: input.generate,
        language: input.language,
      })
      await input.save({ ...doc, state: 'ready' })
    } catch (err) {
      await input.save({
        kind,
        state: 'failed',
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
}
