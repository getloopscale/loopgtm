import { describe, expect, it } from 'vitest'

import type { SourcePage } from '../strategy/sources'
import { testKit } from '../brand/test-kit'
import { writeArticle, type ArticleDraft } from './write-article'
import { acceptsStory, STORY } from '../story/story-fixture'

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
      rules: 'Never state a price.',
      topics: [],
      kit: null,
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
      review: acceptsStory,
      generate: async ({ system, message, refs }) => {
        prompts.push(system, message)
        expect([...refs].sort()).toEqual(['P1', 'S1'])
        return {
          story: STORY,
          title: 'What an always-on agent costs',
          description: 'Compare the monthly price of a small agent.',
          markdown: '## Prices\n\nPro costs $20 [P1].\n\nA rival costs $25 [S1].',
          coverPrompt: 'A coin and a robot',
          coverAlt: 'A robot holding a coin',
        }
      },
      translate: async (draft: ArticleDraft) => ({ ...draft, title: `PT ${draft.title}` }),
      cover: async (request) => ({
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: `image/png;${'prompt' in request ? request.prompt : request.symbol}`,
      }),
      drawFigure: async () => new Uint8Array(),
    })
    expect(asked).toEqual(['What does an always-on agent cost?'])
    expect(prompts[0]).toContain('Plain words.')
    expect(prompts[0]).toContain('Never state a price.')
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
    expect(result.cover.prompt).toBe('A coin and a robot')
    expect(result.versions.en.coverAlt).toBe('A robot holding a coin')
    expect(prompts[0]).toContain('coverPrompt describes a flat illustration')
    expect(prompts[0]).not.toContain('symbol')
  })

  it('places each figure as an image of the article, with its caption cited, in both languages', async () => {
    const drawn: string[] = []
    const result = await writeArticle({
      topic: 'How do I start?',
      plan: null,
      pages: [page],
      voice: null,
      rules: null,
      topics: [],
      kit: null,
      search: async () => [{ url: 'https://docs.example/start', title: 'Start', snippet: '' }],
      readPage: async () => 'Run this: npx create-loopzero my-agent and open the folder.',
      review: acceptsStory,
      generate: async ({ system }) => {
        expect(system).toContain('figures')
        return {
          story: STORY,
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
        if ('text' in figure) drawn.push(figure.text)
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
      rules: null,
      topics: [],
      kit: null,
      search: async () => [],
      readPage: async () => null,
      review: acceptsStory,
      generate: async () => ({
        story: STORY,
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
      rules: null,
      topics: [],
      kit: null,
      search: async () => [],
      readPage: async () => null,
      review: acceptsStory,
      generate: async () => ({
        story: STORY,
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
      rules: null,
      topics: [
        { slug: 'ai-agents', label: 'AI agents' },
        { slug: 'guides', label: 'Guides' },
      ],
      kit: null,
      search: async () => [],
      readPage: async () => null,
      review: acceptsStory,
      generate: async ({ system, topics }) => {
        offered.push(...topics.map((t) => t.slug))
        expect(system).toContain('ai-agents (AI agents)')
        expect(system).toContain('guides (Guides)')
        return {
          story: STORY,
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
      rules: null,
      topics: [],
      kit: null,
      search: async () => [],
      readPage: async () => null,
      review: acceptsStory,
      generate: async ({ system }) => {
        expect(system).not.toContain('topics')
        return {
          story: STORY,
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

  describe('with a brand kit that has symbols', () => {
    const kit = testKit({
      cover: { background: '#E4E1D8', topicColors: { pricing: '#E7C8B3' } },
      symbols: [
        {
          name: 'deploy',
          meaning: 'shipping, deploys, going online',
          alt: 'A hand-drawn arrow rising out of an open box',
          seed: 1,
          shapes: [{ kind: 'line', x1: 200, y1: 275, x2: 200, y2: 85 }],
        },
        {
          name: 'coin',
          meaning: 'pricing, cost, money',
          alt: 'A hand-drawn coin',
          seed: 2,
          shapes: [{ kind: 'circle', x: 200, y: 200, d: 160 }],
        },
      ],
    })

    async function writeWithKit(input: {
      topics: { slug: string; label: string; color?: string }[]
      chosen: string[]
      symbol: string
    }) {
      const systems: string[] = []
      const offered: string[] = []
      const covers: unknown[] = []
      const result = await writeArticle({
        topic: 'What does an agent cost?',
        plan: null,
        pages: [page],
        voice: null,
        rules: null,
        topics: input.topics,
        kit,
        search: async () => [],
        readPage: async () => null,
        review: acceptsStory,
        generate: async ({ system, symbols }) => {
          systems.push(system)
          offered.push(...symbols.map((s) => s.name))
          return {
            story: STORY,
            title: 'What an agent costs',
            description: 'Description long enough.',
            markdown: 'Pro costs $20 [P1].',
            symbol: input.symbol,
            ...(input.chosen.length ? { topics: input.chosen } : {}),
          }
        },
        translate: async (draft) => ({ ...draft, coverAlt: `PT ${draft.coverAlt}` }),
        cover: async (request) => {
          covers.push(request)
          return { bytes: new Uint8Array([7]), mimeType: 'image/webp' }
        },
        drawFigure: async () => new Uint8Array(),
      })
      return { result, system: systems[0]!, offered, covers }
    }

    it('asks the model to pick a symbol by meaning instead of describing a cover', async () => {
      const { system, offered } = await writeWithKit({ topics: [], chosen: [], symbol: 'coin' })
      expect(offered).toEqual(['deploy', 'coin'])
      expect(system).toContain('deploy: shipping, deploys, going online')
      expect(system).toContain('coin: pricing, cost, money')
      expect(system).toContain('symbol')
      expect(system).not.toContain('coverPrompt')
      expect(system).not.toContain('flat illustration')
    })

    it("draws the chosen symbol on the kit's colour for the first topic, with the symbol's alt text", async () => {
      const { result, covers } = await writeWithKit({
        topics: [
          { slug: 'guides', label: 'Guides' },
          { slug: 'pricing', label: 'Pricing' },
        ],
        chosen: ['pricing', 'guides'],
        symbol: 'coin',
      })
      expect(covers).toEqual([{ symbol: 'coin', background: '#E7C8B3' }])
      expect(result.versions.en.coverAlt).toBe('A hand-drawn coin')
      expect(result.versions['pt-br'].coverAlt).toBe('PT A hand-drawn coin')
      expect(result.cover).toEqual({
        bytes: new Uint8Array([7]),
        mimeType: 'image/webp',
        prompt: null,
        symbol: 'coin',
      })
    })

    it("draws on the kit's background when the kit gives the first topic no colour", async () => {
      const { covers } = await writeWithKit({
        topics: [
          // A colour the site's topics.json still lists no longer decides the cover.
          { slug: 'guides', label: 'Guides', color: '#B8D848' },
          { slug: 'pricing', label: 'Pricing' },
        ],
        chosen: ['guides', 'pricing'],
        symbol: 'deploy',
      })
      expect(covers).toEqual([{ symbol: 'deploy', background: '#E4E1D8' }])
    })

    it('refuses a symbol the kit does not have', async () => {
      await expect(writeWithKit({ topics: [], chosen: [], symbol: 'robot' })).rejects.toThrow(
        /symbol "robot"/,
      )
    })
  })

  it('tells the writer to avoid every picture the kit bans, when the kit has no symbols', async () => {
    let system = ''
    let asked = ''
    await writeArticle({
      topic: 't',
      plan: null,
      pages: [page],
      voice: null,
      rules: null,
      topics: [],
      kit: testKit({ imagery: { banned: ['neon glow', 'stock handshakes'], rules: [] } }),
      search: async () => [],
      readPage: async () => null,
      review: acceptsStory,
      generate: async (prompt) => {
        system = prompt.system
        return {
          story: STORY,
          title: 'Title of it',
          description: 'Description long enough.',
          markdown: 'Pro costs $20 [P1].',
          coverPrompt: 'Two coins on a desk',
          coverAlt: 'y',
        }
      },
      translate: async (draft) => draft,
      cover: async (request) => {
        asked = 'prompt' in request ? request.prompt : ''
        return { bytes: new Uint8Array(), mimeType: 'image/png' }
      },
      drawFigure: async () => new Uint8Array(),
    })
    expect(system).toContain('never neon glow or stock handshakes')
    expect(system).toContain('coverPrompt describes a flat illustration')
    expect(asked).toBe('Two coins on a desk')
  })

  it('tells the writer which pictures never to use', async () => {
    let system = ''
    await writeArticle({
      topic: 't',
      plan: null,
      pages: [page],
      voice: null,
      rules: null,
      topics: [],
      kit: null,
      search: async () => [],
      readPage: async () => null,
      review: acceptsStory,
      generate: async (prompt) => {
        system = prompt.system
        return {
          story: STORY,
          title: 'Title of it',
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
    expect(system).toContain(
      'never a robot, a brain, a shield with a lock, circuits, gradients, isometric 3D, generic people or text inside a picture',
    )
  })
})
