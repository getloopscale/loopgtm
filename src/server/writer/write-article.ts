import { sourcePack, type SearchResult, type SourcePage } from '../strategy/sources'
import { numberCitations, slugify, type ArticleSource } from './article'

/** One language version of an article, as it is published. */
export type ArticleDraft = { title: string; description: string; body: string; coverAlt: string }

export type ArticleLanguage = 'en' | 'pt-br'

export type WrittenArticle = {
  slug: string
  versions: Record<ArticleLanguage, ArticleDraft>
  sources: { title: string; url: string }[]
  cover: { bytes: Uint8Array; mimeType: string; prompt: string }
}

/** Search results read per article; each one is fetched and read as a source. */
const SEARCH_RESULTS_READ = 6
/** Text kept from each search result page, so the pack stays within budget. */
const RESULT_CHARS = 6_000

export const ARTICLE_SYSTEM = (
  voice: string | null,
) => `You are the writer of LoopGTM, writing one article for a company's blog.
The reader asked the article's question in a search engine or an AI assistant. Answer it in the first paragraph, then give what they need to act.

Rules:
- Use only the numbered sources. A fact about the company comes only from its own pages (P); a fact about anything else comes from a source too.
- End every line that states a fact with the reference of its source, like [P3] or [S1]. Headings need none.
- Never write a testimonial, a customer, a usage number or a result the sources do not state.
- Write for a reader with no technical background: everyday words, short paragraphs, a list where items are parallel. No em dashes.
- Between 700 and 1500 words. Start with a "## " heading, not with the title.
- coverPrompt describes a flat illustration for the cover, with no text in it; coverAlt describes it for a screen reader.
- Finish by calling submit_result with title, description, markdown (the article body), coverPrompt and coverAlt.
${voice ? `\nThe brand voice to follow:\n${voice}` : ''}`

const LINK = /\]\((https?:\/\/[^)\s]+)\)/g
const linksOf = (md: string) => [...md.matchAll(LINK)].map((m) => m[1]).sort()

export async function writeArticle(input: {
  topic: string
  plan: string | null
  pages: SourcePage[]
  voice: string | null
  search: (query: string) => Promise<SearchResult[]>
  readPage: (url: string) => Promise<string | null>
  generate: (prompt: { system: string; message: string; refs: ReadonlySet<string> }) => Promise<{
    title: string
    description: string
    markdown: string
    coverPrompt: string
    coverAlt: string
  }>
  translate: (draft: ArticleDraft) => Promise<ArticleDraft>
  cover: (prompt: string) => Promise<{ bytes: Uint8Array; mimeType: string }>
}): Promise<WrittenArticle> {
  const found = (await input.search(input.topic)).slice(0, SEARCH_RESULTS_READ)
  const read = await Promise.all(
    found.map(async (r) => ({
      ...r,
      snippet: ((await input.readPage(r.url).catch(() => null)) ?? r.snippet).slice(
        0,
        RESULT_CHARS,
      ),
    })),
  )
  const pack = sourcePack({ pages: input.pages, search: read })
  const titles = new Map<string, string>([
    ...input.pages.map((p) => [p.url, p.title ?? p.url] as const),
    ...read.map((r) => [r.url, r.title] as const),
  ])
  const sources: ArticleSource[] = pack.sources.map((s) => ({
    ref: s.ref,
    url: s.url,
    title: titles.get(s.url) ?? s.url,
  }))
  const message = [
    `The article answers: ${input.topic}`,
    input.plan ? `What the content strategy asks it to do: ${input.plan}` : '',
    '',
    'Sources:',
    '',
    pack.text,
  ].join('\n')
  const written = await input.generate({
    system: ARTICLE_SYSTEM(input.voice),
    message,
    refs: new Set(pack.sources.map((s) => s.ref)),
  })
  const numbered = numberCitations(written.markdown, sources)
  const en: ArticleDraft = {
    title: written.title,
    description: written.description,
    body: numbered.markdown,
    coverAlt: written.coverAlt,
  }
  const pt = await input.translate(en)
  if (linksOf(pt.body).join(' ') !== linksOf(en.body).join(' ')) {
    throw new Error(
      'The translation changed the links of the article, and each link is a cited source',
    )
  }
  const cover = await input.cover(written.coverPrompt)
  return {
    slug: slugify(written.title),
    versions: { en, 'pt-br': pt },
    sources: numbered.sources,
    cover: { ...cover, prompt: written.coverPrompt },
  }
}
