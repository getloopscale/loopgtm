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

  it('refuses a translation that changes the links, since each one is a cited source', async () => {
    const run = writeArticle({
      topic: 't',
      plan: null,
      pages: [page],
      voice: null,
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
    })
    await expect(run).rejects.toThrow(/translation .* links/)
  })
})
