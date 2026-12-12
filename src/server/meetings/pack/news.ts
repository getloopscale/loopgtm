import type { Column, MetricResult } from '../../../shared/analysis'
import { MetricUnavailableError } from '../../analysis/catalog'

/** One story of the news radar, as `topNews` ranks it. */
export type NewsStory = {
  title: string
  summary: string
  url: string
  /** The distinct sources that carry it. */
  sourceCount: number
  /** Points for the content strategy's topic words found in its title and summary. */
  relevance: number
  publishedAt: Date
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const names = (text: string, name: string) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escape(name)}($|[^\\p{L}\\p{N}])`, 'iu').test(text)

/**
 * The week's stories as a pack result: one row per story, its title as text, how many sources
 * carry it and how relevant it is to the project's topics. A story is a fixed thing of the past,
 * so the result has no figure and none of its numbers can be a baseline. With `naming`, only the
 * stories whose title or summary names one of them are kept.
 */
export function newsResult(
  stories: readonly NewsStory[],
  opts: { today: string; naming?: readonly string[] },
): MetricResult {
  const kept = opts.naming
    ? stories.filter((s) => opts.naming!.some((n) => names(`${s.title}\n${s.summary}`, n)))
    : stories
  if (kept.length === 0) {
    throw new MetricUnavailableError(
      opts.naming
        ? `No story of the last 7 days names a competitor (${opts.naming.join(', ')}).`
        : "No story of the last 7 days touches the project's topics. The news radar reads the feeds, Hacker News and Reddit every day.",
    )
  }
  const days = kept.map((s) => s.publishedAt.toISOString().slice(0, 10)).sort()
  const columns: Column[] = [
    { key: 'story', label: 'story', role: 'dimension', unit: 'text' },
    { key: 'published', label: 'published', role: 'dimension', unit: 'date' },
    { key: 'sources', label: 'sources carrying it', role: 'measure', unit: 'count' },
    { key: 'relevance', label: 'relevance to the topics', role: 'measure', unit: 'count' },
    { key: 'url', label: 'link', role: 'dimension', unit: 'text' },
  ]
  return {
    metric: 'news',
    title: opts.naming ? 'Stories of the week that name a competitor' : 'Stories of the week',
    definition:
      'Stories of the last 7 days on the topics of the content strategy. Relevance counts the topic words in the title (3 each) and summary (1 each); sources are the distinct feeds or sites carrying it.',
    source: 'the news radar (RSS feeds, Hacker News and Reddit)',
    from: days[0]!,
    to: opts.today,
    columns,
    rows: kept.map((s) => ({
      story: s.title,
      published: s.publishedAt.toISOString().slice(0, 10),
      sources: s.sourceCount,
      relevance: s.relevance,
      url: s.url,
    })),
    stats: [],
    notes: ['A story is news, not a measure of the site: none of its numbers can be a baseline.'],
  }
}
