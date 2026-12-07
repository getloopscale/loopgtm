/**
 * Which keyword ideas the site already answers (module 7). A keyword is covered when a crawled page
 * holds every one of its words in the title, the description or a heading, or when Search Console
 * already shows the site for that exact search. A searched keyword that is neither is a gap: people
 * look for it and the site has no page for it.
 */
import type { Heading } from '../db/schema'
import type { KeywordIdea } from '../google/keyword-planner'
import type { SearchQuery } from '../google/search-console'

export type SitePage = {
  url: string
  title: string | null
  description: string | null
  headings: Heading[]
}

export type KeywordRow = KeywordIdea & {
  /** The page that holds every word of the keyword, or null. */
  page: string | null
  /** How the site does in Google for this exact search over the period, or null when it never showed. */
  searchConsole: { clicks: number; impressions: number; position: number } | null
  gap: boolean
}

/** Words too common to say anything about a page, in the two languages LoopGTM writes in. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'for',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
  'com',
  'da',
  'das',
  'de',
  'do',
  'dos',
  'e',
  'em',
  'na',
  'no',
  'o',
  'os',
  'as',
  'para',
  'por',
  'um',
  'uma',
])

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim()

/** Lowercase words without a plural s, so "agents" and "agent" meet. */
function words(text: string): string[] {
  return normalize(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
}

export function markGaps(
  ideas: KeywordIdea[],
  queries: SearchQuery[],
  pages: SitePage[],
): KeywordRow[] {
  const byQuery = new Map(queries.map((q) => [normalize(q.query), q]))
  const pageWords = pages.map((p) => ({
    url: p.url,
    words: new Set(
      words([p.title ?? '', p.description ?? '', ...p.headings.map((h) => h.text)].join(' ')),
    ),
  }))
  return ideas.map((idea) => {
    const wanted = words(idea.keyword)
    const match = wanted.length
      ? pageWords.find((p) => wanted.every((w) => p.words.has(w)))
      : undefined
    const query = byQuery.get(normalize(idea.keyword))
    const searchConsole = query
      ? { clicks: query.clicks, impressions: query.impressions, position: query.position }
      : null
    return {
      ...idea,
      page: match?.url ?? null,
      searchConsole,
      gap: idea.monthlySearches > 0 && !match && !searchConsole,
    }
  })
}
