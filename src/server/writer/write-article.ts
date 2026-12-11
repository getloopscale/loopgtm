import { sourcePack, type SearchResult, type SourcePage } from '../strategy/sources'
import { numberCitations, slugify, type ArticleSource } from './article'
import { imagePathsOf, placeFigures, type Figure } from './figures'
import { MAX_ARTICLE_TOPICS, type SiteTopic } from './topics'

/** One language version of an article, as it is published. */
export type ArticleDraft = { title: string; description: string; body: string; coverAlt: string }

export type ArticleLanguage = 'en' | 'pt-br'

export type WrittenArticle = {
  slug: string
  versions: Record<ArticleLanguage, ArticleDraft>
  sources: { title: string; url: string }[]
  cover: { bytes: Uint8Array; mimeType: string; prompt: string }
  /** The figures as images, in the order the bodies number them. */
  figures: { bytes: Uint8Array; alt: string }[]
  /** The slugs of the site's topics the article belongs to; empty when the site lists none. */
  topics: string[]
}

/** Search results read per article; each one is fetched and read as a source. */
const SEARCH_RESULTS_READ = 6
/** Text kept from each search result page, so the pack stays within budget. */
const RESULT_CHARS = 6_000

const topicRule = (topics: readonly SiteTopic[]) =>
  topics.length
    ? `- Pick 1 to ${MAX_ARTICLE_TOPICS} topics that describe the article, from this list of the site's topics, and give their slugs in topics:
${topics.map((t) => `  - ${t.slug} (${t.label})`).join('\n')}
`
    : ''

export const ARTICLE_SYSTEM = (
  voice: string | null,
  topics: readonly SiteTopic[],
) => `You are the writer of LoopGTM, writing one article for a company's blog.
The reader asked the article's question in a search engine or an AI assistant. Answer it in the first paragraph, then give what they need to act.

Rules:
- Use only the numbered sources. A fact about the company comes only from its own pages (P); a fact about anything else comes from a source too.
- End every line that states a fact with the reference of its source, like [P3] or [S1]. Headings need none.
- Never write a testimonial, a customer, a usage number or a result the sources do not state.
- For a how-to or technical article, write for a developer: name the real files, folders, commands and APIs the sources show, with their full paths. For any other article, write for a reader with no technical background. Either way: everyday words, short paragraphs, a list where items are parallel. No em dashes.
- Write only for the reader. Never leave a note for an editor or reviewer in the article (an editorial review, a to-do, a reminder to check something). When a source does not show a fact or a figure, leave it out.
- A how-to or technical article shows what the reader will see. Add figures: the folder tree of the project, what the terminal prints, or the code to write, each copied word for word from one source and citing it in ref. Put [[figure:n]] alone on a line where figure n belongs, numbered from 1 in the order of the figures list. Give each a caption and alt text. Any other article has no figures.
- Between 700 and 1500 words. Start with a "## " heading, not with the title.
- coverPrompt describes a flat illustration for the cover, with no text in it; coverAlt describes it for a screen reader.
${topicRule(topics)}- Finish by calling submit_result with title, description, markdown (the article body), coverPrompt, coverAlt${topics.length ? ', topics' : ''} and figures (an empty list when there are none).
${voice ? `\nThe brand voice to follow:\n${voice}` : ''}`

const LINK = /\]\((https?:\/\/[^)\s]+)\)/g
const linksOf = (md: string) => [...md.matchAll(LINK)].map((m) => m[1]).sort()

export async function writeArticle(input: {
  topic: string
  plan: string | null
  pages: SourcePage[]
  voice: string | null
  /** The topics the site lists; the writer picks the article's topics from them. */
  topics: readonly SiteTopic[]
  search: (query: string) => Promise<SearchResult[]>
  readPage: (url: string) => Promise<string | null>
  generate: (prompt: {
    system: string
    message: string
    refs: ReadonlySet<string>
    sourceBodies: ReadonlyMap<string, string>
    topics: readonly SiteTopic[]
  }) => Promise<{
    title: string
    description: string
    markdown: string
    coverPrompt: string
    coverAlt: string
    figures?: Figure[]
    topics?: string[]
  }>
  translate: (draft: ArticleDraft) => Promise<ArticleDraft>
  cover: (prompt: string) => Promise<{ bytes: Uint8Array; mimeType: string }>
  drawFigure: (figure: Figure) => Promise<Uint8Array>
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
    system: ARTICLE_SYSTEM(input.voice, input.topics),
    message,
    refs: new Set(pack.sources.map((s) => s.ref)),
    sourceBodies: pack.bodies,
    topics: input.topics,
  })
  const slug = slugify(written.title)
  const figures = written.figures ?? []
  const numbered = numberCitations(placeFigures(written.markdown, figures, slug), sources)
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
  if (imagePathsOf(pt.body).join(' ') !== imagePathsOf(en.body).join(' ')) {
    throw new Error('The translation dropped or moved a figure of the article')
  }
  const cover = await input.cover(written.coverPrompt)
  const drawn = []
  for (const figure of figures)
    drawn.push({ bytes: await input.drawFigure(figure), alt: figure.alt })
  return {
    slug,
    versions: { en, 'pt-br': pt },
    sources: numbered.sources,
    cover: { ...cover, prompt: written.coverPrompt },
    figures: drawn,
    topics: input.topics.length ? (written.topics ?? []) : [],
  }
}
