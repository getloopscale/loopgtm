import { describe, expect, it } from 'vitest'

import { rankStories, topicWords } from './score'

describe('the words of the strategy topics', () => {
  it('takes the topic lines and drops short and common words', () => {
    expect(
      topicWords(
        '## Agent hosting\nGap: How do I deploy an AI agent?\nPlan: A guide to the agent runtime.',
      ),
    ).toEqual(['agent', 'hosting', 'deploy', 'guide', 'runtime'])
  })
})

describe('ranking stories', () => {
  const now = new Date('2026-12-05T12:00:00Z')
  const story = (title: string, sources: string[], hoursAgo = 1, summary = '') => ({
    title,
    summary,
    url: `https://example.com/${encodeURIComponent(title)}`,
    sources,
    publishedAt: new Date(now.getTime() - hoursAgo * 3_600_000),
  })

  it('counts a topic word in the title three times and in the summary once', () => {
    const [ranked] = rankStories([story('Agent hosting news', ['hn'], 1, 'about deploy')], {
      words: ['agent', 'hosting', 'deploy'],
      now,
    })
    expect(ranked!.relevance).toBe(7)
  })

  it('leaves out stories that match no topic, and keeps heat apart from confidence', () => {
    const ranked = rankStories(
      [
        story('Agent runtime launch', ['hn', 'reddit', 'rss:a'], 2),
        story('Agent runtime launch two', ['hn'], 1),
        story('Cooking tips', ['hn', 'reddit'], 1),
      ],
      { words: ['agent', 'runtime'], now },
    )
    expect(ranked.map((r) => r.title)).toEqual(['Agent runtime launch', 'Agent runtime launch two'])
    expect(ranked[0]).toMatchObject({ confidence: 'confirmed', sourceCount: 3 })
    expect(ranked[1]).toMatchObject({ confidence: 'single source', sourceCount: 1 })
    expect(ranked[0]!.heat).toBeGreaterThan(ranked[1]!.heat)
  })
})
