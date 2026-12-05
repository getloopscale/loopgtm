/**
 * How much a story matters to the project: the topic words of its content strategy found in the
 * title (three points each) and in the summary (one point), as the n8n news digest scores. Heat,
 * how many sources carry it and how fresh it is, is kept apart from confidence, whether more than
 * one source confirms it, as the Trend Radar keeps them apart. No code was taken from either.
 */
import { STOP_WORDS, words } from './words'

/** Words of four letters or more on the strategy's headings, gaps and plans, first seen first. */
export function topicWords(strategy: string): string[] {
  const found = new Set<string>()
  for (const raw of strategy.split('\n')) {
    const line = raw.trim()
    const text = /^#{1,6}\s+(.*)$/.exec(line)?.[1] ?? /^(?:Gap|Plan):\s*(.*)$/.exec(line)?.[1]
    if (!text) continue
    for (const w of words(text)) if (w.length >= 4 && !STOP_WORDS.has(w)) found.add(w)
  }
  return [...found]
}

export type StoryToRank = {
  title: string
  summary: string
  url: string
  /** The distinct sources that carry the story. */
  sources: string[]
  publishedAt: Date
}

export type RankedStory = StoryToRank & {
  relevance: number
  heat: number
  sourceCount: number
  confidence: 'confirmed' | 'single source'
}

/** The stories that touch a topic, most relevant first, then hottest. */
export function rankStories(
  stories: readonly StoryToRank[],
  opts: { words: readonly string[]; now: Date },
): RankedStory[] {
  const has = (text: string, word: string) => words(text).some((w) => w.startsWith(word))
  return stories
    .map((story) => {
      const relevance = opts.words.reduce(
        (sum, word) => sum + (has(story.title, word) ? 3 : 0) + (has(story.summary, word) ? 1 : 0),
        0,
      )
      const sourceCount = new Set(story.sources).size
      const days = Math.max(0, opts.now.getTime() - story.publishedAt.getTime()) / 86_400_000
      return {
        ...story,
        relevance,
        heat: sourceCount / (1 + days),
        sourceCount,
        confidence: sourceCount > 1 ? ('confirmed' as const) : ('single source' as const),
      }
    })
    .filter((story) => story.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || b.heat - a.heat)
}
