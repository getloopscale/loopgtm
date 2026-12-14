import { describe, expect, it } from 'vitest'

import { MetricUnavailableError } from '../../analysis/catalog'
import { testPackDeps, TODAY } from '../test-kit'
import { buildPack, DOCUMENT_CHARS_MAX } from './build'
import { competitorsResult, type CompetitorsSnapshot } from './competitors'
import { packFacts } from './facts'
import { newsResult, type NewsStory } from './news'

const at = (day: string) => new Date(`${day}T09:00:00Z`)

const STORIES: NewsStory[] = [
  {
    title: 'Invoice reminders now required by law in the EU',
    summary: 'A new rule for late payments.',
    url: 'https://news.example/eu',
    sourceCount: 3,
    relevance: 7,
    publishedAt: at('2026-12-10'),
  },
  {
    title: 'Paydue raises a seed round',
    summary: 'The invoice tool Paydue raised money.',
    url: 'https://news.example/paydue',
    sourceCount: 1,
    relevance: 4,
    publishedAt: at('2026-12-08'),
  },
]

describe('the news result of a pack', () => {
  it('gives each story its source count and relevance as facts, none of them trackable', () => {
    const result = newsResult(STORIES, { today: TODAY })
    const facts = packFacts(
      { ref: 'q4', origin: { kind: 'news' }, result, readAt: new Date() },
      { today: TODAY },
    )
    expect(facts.find((f) => f.id === 'q4.1.sources')).toMatchObject({
      value: 3,
      label: expect.stringContaining('Invoice reminders now required'),
    })
    expect(facts.find((f) => f.id === 'q4.2.relevance')?.value).toBe(4)
    expect(facts.length).toBeGreaterThan(0)
    expect(facts.filter((f) => f.trackable)).toEqual([])
  })

  it('keeps only the stories that name a competitor when asked', () => {
    const result = newsResult(STORIES, { today: TODAY, naming: ['Paydue'] })
    expect(result.rows.map((r) => r.story)).toEqual(['Paydue raises a seed round'])
  })

  it('is missing, with why, when there is no story', () => {
    expect(() => newsResult([], { today: TODAY })).toThrow(MetricUnavailableError)
    expect(() => newsResult(STORIES, { today: TODAY, naming: ['Nobody'] })).toThrow(/Nobody/)
  })
})

const answer = (over: Partial<CompetitorsSnapshot['answers'][number]>) => ({
  prompt: 'best invoice reminder tool',
  engine: 'chatgpt',
  askedAt: at('2026-12-10'),
  domainCited: false,
  brandMentioned: false,
  competitorsCited: [],
  competitorsMentioned: [],
  error: null,
  ...over,
})

const SNAPSHOT: CompetitorsSnapshot = {
  site: 'acme-invoices.example',
  competitors: [
    { name: 'Paydue', domain: 'paydue.example' },
    { name: 'Billo', domain: 'billo.example' },
  ],
  answers: [
    answer({ domainCited: true, brandMentioned: true, competitorsCited: ['Paydue'] }),
    // An older answer of the same prompt and assistant is not the latest, so it does not count.
    answer({ askedAt: at('2026-12-01'), competitorsCited: ['Billo'] }),
    answer({ engine: 'gemini', competitorsCited: ['Paydue'], competitorsMentioned: ['Billo'] }),
    answer({ prompt: 'invoice software', competitorsMentioned: ['Paydue'] }),
    answer({ prompt: 'invoice software', engine: 'gemini', error: 'timeout' }),
  ],
}

describe('the competitors result of a pack', () => {
  const facts = () =>
    packFacts(
      {
        ref: 'q1',
        origin: { kind: 'competitors' },
        result: competitorsResult(SNAPSHOT),
        readAt: new Date(),
      },
      { today: TODAY },
    )

  it('counts per competitor the latest AI answers that cite it and that name it', () => {
    const rows = competitorsResult(SNAPSHOT).rows
    expect(rows).toEqual([
      { name: 'acme-invoices.example (this site)', cited: 1, mentioned: 1 },
      { name: 'Paydue', cited: 2, mentioned: 1 },
      { name: 'Billo', cited: 0, mentioned: 1 },
    ])
  })

  it("makes the site's own cited and mentioned counts trackable, and nothing else", () => {
    expect(
      facts()
        .filter((f) => f.trackable)
        .map((f) => [f.id, f.value]),
    ).toEqual([
      ['q1.site.cited', 1],
      ['q1.site.mentioned', 1],
    ])
  })

  it('is missing when no assistant answered yet', () => {
    expect(() => competitorsResult({ ...SNAPSHOT, answers: [] })).toThrow(MetricUnavailableError)
  })
})

describe('a pack of the published review', () => {
  it('lists published items that have no metrics under missing, and measured X posts as facts', async () => {
    const deps = testPackDeps({
      publishedItems: async () => [
        {
          draftId: 'd1',
          channel: 'x',
          body: 'Late invoices cost you a week of cash.',
          publishedAt: at('2026-12-09'),
        },
        {
          draftId: 'd2',
          channel: 'linkedin',
          body: 'Three reminder templates that get paid.',
          publishedAt: at('2026-12-08'),
        },
        {
          draftId: 'd3',
          channel: 'blog',
          body: 'How to write a payment reminder',
          publishedAt: at('2026-12-01'),
        },
      ],
    })
    deps.metrics.posts = async () => [
      {
        followers: null,
        draftId: 'd1',
        channel: 'x',
        body: 'Late invoices cost you a week of cash.',
        url: 'https://x.com/acme/status/1',
        publishedAt: '2026-12-09T09:00:00Z',
        impressions: 812,
        engagements: 31,
      },
    ]
    const pack = await buildPack(
      [{ kind: 'metric', query: { metric: 'post_performance' } }],
      deps,
      {
        unmeasuredDays: 28,
      },
    )
    expect(pack.facts.find((f) => f.id === 'q1.1.impressions')?.value).toBe(812)
    const unmeasured = pack.missing.filter((m) => m.source === 'unmeasured')
    expect(unmeasured.map((m) => m.reason)).toEqual([
      expect.stringMatching(/linkedin.*Three reminder templates.*2026-12-08/),
      expect.stringMatching(/blog.*How to write a payment reminder.*2026-12-01/),
    ])
  })
})

describe('the strategy documents of a pack', () => {
  it('reads a ready document as context, cut to the cap', async () => {
    const long = `# Content strategy\n\n${'Plan: one guide a week on late payments. '.repeat(200)}`
    const pack = await buildPack(
      [{ kind: 'overview' }],
      testPackDeps({
        document: async (kind) =>
          kind === 'content-strategy' ? { state: 'ready', content: long, error: null } : null,
      }),
      { documents: ['content-strategy'] },
    )
    expect(pack.documents).toHaveLength(1)
    expect(pack.documents[0]).toMatchObject({ kind: 'content-strategy', cut: true })
    expect(pack.documents[0]!.text.length).toBeLessThanOrEqual(DOCUMENT_CHARS_MAX)
    expect(pack.documents[0]!.text.startsWith('# Content strategy')).toBe(true)
  })

  it('records a document that is not ready under missing, and goes on', async () => {
    const pack = await buildPack(
      [{ kind: 'overview' }],
      testPackDeps({
        document: async () => ({ state: 'writing', content: '', error: null }),
      }),
      { documents: ['competitors'] },
    )
    expect(pack.documents).toEqual([])
    expect(pack.missing).toContainEqual({
      source: 'competitors document',
      reason: 'The competitors document is writing.',
    })
  })
})
