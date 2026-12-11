import { describe, expect, it } from 'vitest'

import type { SourcePage } from '../strategy/sources'
import { writeArticle, type ArticleDraft } from './write-article'

const page: SourcePage = {
  url: 'https://site.example/pricing/',
  status: 200,
  title: 'Pricing',
  description: null,
  headings: [],
  text: 'Pro costs $20 per developer.',
  contentHash: 'h',
}

describe('writeArticle', () => {
  it('researches the topic, writes with numbered sources, translates, and draws a cover', async () => {
    const asked: string[] = []
    const prompts: string[] = []
    const result = await writeArticle({
      topic: 'What does an always-on agent cost?',
      plan: 'Publish a worksheet.',
      pages: [page, { ...page, url: 'https://site.example/gone/', status: 404 }],
      voice: 'Plain words.',
      topics: [],
      search: async (q) => {
        asked.push(q)
        return [
          {
            url: 'https://rival.example/pricing',
            title: 'Rival pricing',
            snippet: 'Rival costs $25.',
          },
        ]
      },
      readPage: async (url) =>
        url.includes('rival') ? 'Rival costs $25 a month for one service.' : null,
      generate: async ({ system, message, refs }) => {
        prompts.push(system, message)
        expect([...refs].sort()).toEqual(['P1', 'S1'])
        return {
          title: 'What an always-on agent costs',
          description: 'Compare the monthly price of a small agent.',
          markdown: '## Prices\n\nPro costs $20 [P1].\n\nA rival costs $25 [S1].',
          coverPrompt: 'A coin and a robot',
          coverAlt: 'A robot holding a coin',
        }
      },
      translate: async (draft: ArticleDraft) => ({ ...draft, title: `PT ${draft.title}` }),
      cover: async (prompt) => ({
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: `image/png;${prompt}`,
      }),
      drawFigure: async () => new Uint8Array(),
    })
    expect(asked).toEqual(['What does an always-on agent cost?'])
    expect(prompts[0]).toContain('Plain words.')
    expect(prompts[1]).toContain('Publish a worksheet.')
    expect(prompts[1]).toContain('Rival costs $25 a month for one service.')
    expect(result.slug).toBe('what-an-always-on-agent-costs')
    expect(result.versions.en.body).toBe(
      '## Prices\n\nPro costs $20 [[1]](https://site.example/pricing/).\n\nA rival costs $25 [[2]](https://rival.example/pricing).',
    )
    expect(result.versions['pt-br'].title).toBe('PT What an always-on agent costs')
    expect(result.sources).toEqual([
      { title: 'Pricing', url: 'https://site.example/pricing/' },
      { title: 'Rival pricing', url: 'https://rival.example/pricing' },
    ])
    expect(result.cover.mimeType).toBe('image/png;A coin and a robot')
  })

  it('places each figure as an image of the article, with its caption cited, in both languages', async () => {
    const drawn: string[] = []
    const result = await writeArticle({
      topic: 'How do I start?',
      plan: null,
      pages: [page],
      voice: null,
      topics: [],
      search: async () => [{ url: 'https://docs.example/start', title: 'Start', snippet: '' }],
      readPage: async () => 'Run this: npx create-loopzero my-agent and open the folder.',
      generate: async ({ system }) => {
        expect(system).toContain('figures')
        return {
          title: 'Start an agent app',
          description: 'Create the project and open it in a minute.',
          markdown: '## Create it\n\nRun the creator [S1].\n\n[[figure:1]]',
          coverPrompt: 'A terminal',
          coverAlt: 'A terminal window',
          figures: [
            {
              kind: 'terminal' as const,
              ref: 'S1',
              text: 'npx create-loopzero\nmy-agent',
              caption: 'The command',
              alt: 'A terminal running npx create-loopzero my-agent',
            },
          ],
        }
      },
      translate: async (draft) => ({
        ...draft,
        body: draft.body.replace('The command', 'O comando'),
      }),
      cover: async () => ({ bytes: new Uint8Array([1]), mimeType: 'image/png' }),
      drawFigure: async (figure) => {
        drawn.push(figure.text)
        return new Uint8Array([9])
      },
    })
    expect(result.versions.en.body).toBe(
      '## Create it\n\nRun the creator [[1]](https://docs.example/start).\n\n' +
        '![A terminal running npx create-loopzero my-agent](/blog/start-an-agent-app-1.webp)\n\n' +
        '*The command* [[1]](https://docs.example/start)',
    )
    expect(result.versions['pt-br'].body).toContain('*O comando*')
    expect(drawn).toEqual(['npx create-loopzero\nmy-agent'])
    expect(result.figures).toEqual([
      { bytes: new Uint8Array([9]), alt: 'A terminal running npx create-loopzero my-agent' },
    ])
  })

  it('refuses a translation that drops a figure', async () => {
    const run = writeArticle({
      topic: 't',
      plan: null,
      pages: [page],
      voice: null,
      topics: [],
      search: async () => [],
      readPage: async () => null,
      generate: async () => ({
        title: 'Title of it',
        description: 'Description long enough.',
        markdown: 'Pro costs $20 [P1].\n\n[[figure:1]]',
        coverPrompt: 'x',
        coverAlt: 'y',
        figures: [
          { kind: 'code' as const, ref: 'P1', text: 'Pro costs $20', caption: 'c', alt: 'a' },
        ],
      }),
      translate: async (draft) => ({
        ...draft,
        body: draft.body.replace(/!\[[^\]]*\]\([^)]*\)/, ''),
      }),
      cover: async () => ({ bytes: new Uint8Array(), mimeType: 'image/png' }),
      drawFigure: async () => new Uint8Array([1]),
    })
    await expect(run).rejects.toThrow(/translation .* figure/)
  })

  it('refuses a translation that changes the links, since each one is a cited source', async () => {
    const run = writeArticle({
      topic: 't',
      plan: null,
      pages: [page],
      voice: null,
      topics: [],
      search: async () => [],
      readPage: async () => null,
      generate: async () => ({
        title: 'Title',
        description: 'Description long enough.',
        markdown: 'Pro costs $20 [P1].',
        coverPrompt: 'x',
        coverAlt: 'y',
      }),
      translate: async (draft) => ({ ...draft, body: 'Pro custa $20.' }),
      cover: async () => ({ bytes: new Uint8Array(), mimeType: 'image/png' }),
      drawFigure: async () => new Uint8Array(),
    })
    await expect(run).rejects.toThrow(/translation .* links/)
  })
  it('asks the writer for topics from the site list and returns the ones it chose', async () => {
    const offered: string[] = []
    const result = await writeArticle({
      topic: 'How do I deploy an agent?',
      plan: null,
      pages: [page],
      voice: null,
      topics: [
        { slug: 'ai-agents', label: 'AI agents' },
        { slug: 'guides', label: 'Guides' },
      ],
      search: async () => [],
      readPage: async () => null,
      generate: async ({ system, topics }) => {
        offered.push(...topics.map((t) => t.slug))
        expect(system).toContain('ai-agents (AI agents)')
        expect(system).toContain('guides (Guides)')
        return {
          title: 'Deploy an agent',
          description: 'Description long enough.',
          markdown: 'Pro costs $20 [P1].',
          coverPrompt: 'x',
          coverAlt: 'y',
          topics: ['guides'],
        }
      },
      translate: async (draft) => draft,
      cover: async () => ({ bytes: new Uint8Array(), mimeType: 'image/png' }),
      drawFigure: async () => new Uint8Array(),
    })
    expect(offered).toEqual(['ai-agents', 'guides'])
    expect(result.topics).toEqual(['guides'])
  })

  it('does not ask for topics when the site lists none, and returns none', async () => {
    const result = await writeArticle({
      topic: 'How do I deploy an agent?',
      plan: null,
      pages: [page],
      voice: null,
      topics: [],
      search: async () => [],
      readPage: async () => null,
      generate: async ({ system }) => {
        expect(system).not.toContain('topics')
        return {
          title: 'Deploy an agent',
          description: 'Description long enough.',
          markdown: 'Pro costs $20 [P1].',
          coverPrompt: 'x',
          coverAlt: 'y',
        }
      },
      translate: async (draft) => draft,
      cover: async () => ({ bytes: new Uint8Array(), mimeType: 'image/png' }),
      drawFigure: async () => new Uint8Array(),
    })
    expect(result.topics).toEqual([])
  })
})
