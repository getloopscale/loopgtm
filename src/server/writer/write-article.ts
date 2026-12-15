import type { BrandKit, BrandSymbol } from '../../shared/brand'
import type { Story } from '../../shared/story'
import { STORY_FIELD, storyMethod } from '../story/method'
import { StoryRefusedError, writeReviewed, type ReviewStory } from '../story/review'
import { sourcePack, type SearchResult, type SourcePage } from '../strategy/sources'
import { teamRulesSection } from '../team/rules'
import { numberCitations, slugify, type ArticleSource } from './article'
import { bannedImagery, DEFAULT_BANNED_IMAGERY, listOr } from './cover'
import { imagePathsOf, placeFigures, type Figure } from './figures'
import { MAX_ARTICLE_TOPICS, type SiteTopic } from './topics'

/** One language version of an article, as it is published. */
export type ArticleDraft = { title: string; description: string; body: string; coverAlt: string }

export type ArticleLanguage = 'en' | 'pt-br'

export type WrittenArticle = {
  slug: string
  versions: Record<ArticleLanguage, ArticleDraft>
  sources: { title: string; url: string }[]
  /** The prompt the image model drew from, or the symbol of the project's brand kit it shows. */
  cover: { bytes: Uint8Array; mimeType: string; prompt: string | null; symbol: string | null }
  /** The figures as images, in the order the bodies number them. */
  figures: { bytes: Uint8Array; alt: string }[]
  /** The slugs of the site's topics the article belongs to; empty when the site lists none. */
  topics: string[]
  /** The story the article tells, as its writer stated it and the reviewer accepted. */
  story: Story
}

/** What the cover shows: a picture the image model draws, or a symbol of the brand kit on a colour. */
export type CoverRequest = { prompt: string } | { symbol: string; background: string }

/** A symbol as the writer is offered it: its name and what it means. */
export type CoverChoice = Pick<BrandSymbol, 'name' | 'meaning'>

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

const coverRules = (symbols: readonly CoverChoice[]) =>
  symbols.length
    ? `- Pick the cover symbol whose meaning fits the article best, from this list, and give its name in symbol:
${symbols.map((s) => `  - ${s.name}: ${s.meaning}`).join('\n')}
`
    : `- coverPrompt describes a flat illustration for the cover, with no text in it; coverAlt describes it for a screen reader.
`

export const ARTICLE_SYSTEM = (
  voice: string | null,
  topics: readonly SiteTopic[],
  symbols: readonly CoverChoice[] = [],
  banned: readonly string[] = DEFAULT_BANNED_IMAGERY,
  rules: string | null = null,
) => `You are the writer of LoopGTM, writing one article for a company's blog.
The reader asked the article's question in a search engine or an AI assistant. Answer it in the first paragraph, then give what they need to act.

Rules:
- Write the article once, in English only, even when the brief asks for another language or for two: the Portuguese version is translated from yours afterwards.
- Use only the numbered sources. A fact about the company comes only from its own pages (P); a fact about anything else comes from a source too.
- End every line that states a fact with the reference of its source, like [P3] or [S1]. Headings need none.
- Never write a testimonial, a customer, a usage number or a result the sources do not state.
- For a how-to or technical article, write for a developer: name the real files, folders, commands and APIs the sources show, with their full paths. For any other article, write for a reader with no technical background. Either way: everyday words, short paragraphs, a list where items are parallel. No em dashes.
- Write only for the reader. Never leave a note for an editor or reviewer in the article (an editorial review, a to-do, a reminder to check something). When a source does not show a fact or a figure, leave it out.
- A how-to or technical article shows what the reader will see. Add figures: the folder tree of the project (tree), what the terminal prints (terminal), or the code to write (code), each with its text copied word for word from one source and citing it in ref.
- Any article may add one figure of kind flow, rows or bars when it explains a sequence of steps (flow), a before and after (rows) or numbers from the sources (bars). It cites its source in ref; every number in it comes from that source, and each display of a bar is the value written exactly as the source writes it. Never add a decorative figure.
- Put [[figure:n]] alone on a line where figure n belongs, numbered from 1 in the order of the figures list. Give each figure a caption and alt text.
- Between 700 and 1500 words. Start with a "## " heading, not with the title.
- For any image you describe or choose: never ${listOr(banned)}.
${coverRules(symbols)}${topicRule(topics)}- Finish by calling submit_result with title, description, markdown (the article body), story, ${symbols.length ? 'symbol' : 'coverPrompt, coverAlt'}${topics.length ? ', topics' : ''} and figures (an empty list when there are none).
- ${STORY_FIELD}

${storyMethod('article')}
${voice ? `\nThe brand voice to follow:\n${voice}` : ''}${teamRulesSection(rules)}`

const LINK = /\]\((https?:\/\/[^)\s]+)\)/g
const linksOf = (md: string) => [...md.matchAll(LINK)].map((m) => m[1]).sort()

export async function writeArticle(input: {
  topic: string
  plan: string | null
  pages: SourcePage[]
  voice: string | null
  /** The owner's rules for everything written for the project; null when there are none. */
  rules: string | null
  /** The topics the site lists; the writer picks the article's topics from them. */
  topics: readonly SiteTopic[]
  /**
   * The project's brand kit. When it has symbols the cover is one of them; with none, or with no
   * kit, the image model draws it, kept away from the kit's banned imagery.
   */
  kit: BrandKit | null
  search: (query: string) => Promise<SearchResult[]>
  readPage: (url: string) => Promise<string | null>
  generate: (prompt: {
    system: string
    message: string
    refs: ReadonlySet<string>
    sourceBodies: ReadonlyMap<string, string>
    topics: readonly SiteTopic[]
    /** The symbols of the brand kit; empty when it has none. */
    symbols: readonly CoverChoice[]
  }) => Promise<{
    title: string
    description: string
    markdown: string
    /** Asked for only when the kit has no symbols. */
    coverPrompt?: string
    coverAlt?: string
    /** Asked for only when the kit has symbols: the name of one of them. */
    symbol?: string
    figures?: Figure[]
    topics?: string[]
    story: Story
  }>
  /** Reads the article's story; one sent back is written once more, and a second refusal throws. */
  review: ReviewStory
  translate: (draft: ArticleDraft) => Promise<ArticleDraft>
  cover: (request: CoverRequest) => Promise<{ bytes: Uint8Array; mimeType: string }>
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
  const symbols = input.kit?.symbols ?? []
  const system = ARTICLE_SYSTEM(
    input.voice,
    input.topics,
    symbols,
    bannedImagery(input.kit),
    input.rules,
  )
  const { written, problems } = await writeReviewed({
    write: (feedback) =>
      input.generate({
        system,
        message: feedback ? `${message}\n${feedback}` : message,
        refs: new Set(pack.sources.map((s) => s.ref)),
        sourceBodies: pack.bodies,
        topics: input.topics,
        symbols,
      }),
    piece: (a) => ({
      format: 'article',
      text: `${a.title}\n\n${a.markdown}`,
      story: a.story,
      sources: message,
    }),
    review: input.review,
  })
  if (problems.length > 0) throw new StoryRefusedError(problems)
  const topics = input.topics.length ? (written.topics ?? []) : []
  const cover = coverOf(written, input.kit, topics)
  const slug = slugify(written.title)
  const figures = written.figures ?? []
  const numbered = numberCitations(placeFigures(written.markdown, figures, slug), sources)
  const en: ArticleDraft = {
    title: written.title,
    description: written.description,
    body: numbered.markdown,
    coverAlt: cover.alt,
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
  const image = await input.cover(cover.request)
  const drawn = []
  for (const figure of figures)
    drawn.push({ bytes: await input.drawFigure(figure), alt: figure.alt })
  return {
    slug,
    versions: { en, 'pt-br': pt },
    sources: numbered.sources,
    cover: {
      ...image,
      prompt: 'prompt' in cover.request ? cover.request.prompt : null,
      symbol: 'symbol' in cover.request ? cover.request.symbol : null,
    },
    figures: drawn,
    topics,
    story: written.story,
  }
}

/**
 * What to draw on the cover and how to describe it. With symbols in the kit: the chosen symbol on
 * the kit's colour for the article's first topic, or on the kit's background, described by the
 * symbol's alt text. Without: the picture the writer described.
 */
function coverOf(
  written: { coverPrompt?: string; coverAlt?: string; symbol?: string },
  kit: BrandKit | null,
  chosenTopics: readonly string[],
): { request: CoverRequest; alt: string } {
  if (kit?.symbols.length) {
    const symbol = kit.symbols.find((s) => s.name === written.symbol)
    if (!symbol) {
      throw new Error(
        `The writer picked the cover symbol "${written.symbol ?? ''}", which the brand kit does not have`,
      )
    }
    const first = chosenTopics[0]
    const background = (first && kit.cover.topicColors[first]) || kit.cover.background
    return { request: { symbol: symbol.name, background }, alt: symbol.alt }
  }
  if (!written.coverPrompt || !written.coverAlt) {
    throw new Error('The writer sent no coverPrompt and coverAlt for the cover')
  }
  return { request: { prompt: written.coverPrompt }, alt: written.coverAlt }
}
