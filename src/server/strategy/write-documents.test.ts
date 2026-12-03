import { describe, expect, it } from 'vitest'

import type { SourcePage } from './sources'
import { competitorQueries, writeDocuments, type DocumentOutcome } from './write-documents'

const pages: SourcePage[] = [
  {
    url: 'https://example.com/',
    status: 200,
    title: 'Example',
    description: 'Hosting for agents',
    headings: [{ level: 1, text: 'Example hosts agents' }],
    text: 'Example hosts agents.',
    contentHash: 'h1',
  },
]

function deps(
  search?: (q: string, n: number) => Promise<{ title: string; url: string; snippet: string }[]>,
) {
  const outcomes: DocumentOutcome[] = []
  const prompts: string[] = []
  const systems: string[] = []
  return {
    outcomes,
    prompts,
    systems,
    input: {
      siteUrl: 'https://example.com/',
      pages,
      search: search ? { adapter: search } : { offReason: 'set BRAVE_API_KEY' },
      styles: async () => [
        { url: 'https://example.com/a.css', summary: 'Colours by use: #111415 (3)' },
      ],
      generate: async ({ message, system }: { message: string; system: string }) => {
        prompts.push(message)
        systems.push(system)
        const ref = message.includes('[S1]') ? 'S1' : message.includes('[D1]') ? 'D1' : 'P1'
        return { markdown: `# Doc\n\nA fact [${ref}].`, model: 'm', cost: 0 }
      },
      save: async (outcome: DocumentOutcome) => {
        outcomes.push(outcome)
      },
    },
  }
}

describe('writeDocuments', () => {
  it('writes in the project language: English by default, Brazilian Portuguese when set', async () => {
    const english = deps()
    await writeDocuments({ ...english.input, kinds: ['product'] })
    expect(english.systems[0]).toContain('in English')
    const brazil = deps()
    await writeDocuments({ ...brazil.input, kinds: ['product'], language: 'pt-BR' })
    expect(brazil.systems[0]).toContain(
      'in Brazilian Portuguese (pt-BR, never European Portuguese)',
    )
    expect(brazil.systems[0]).not.toContain('in English')
  })

  it('writes every kind asked for, and blocks competitors when no search provider is set', async () => {
    const d = deps()
    await writeDocuments({ ...d.input, kinds: ['product', 'competitors', 'design-guide'] })
    expect(d.outcomes.map((o) => [o.kind, o.state])).toEqual([
      ['product', 'ready'],
      ['competitors', 'blocked'],
      ['design-guide', 'ready'],
    ])
    expect(d.outcomes[1]).toMatchObject({ error: expect.stringContaining('BRAVE_API_KEY') })
    expect(d.prompts[1]).toContain('[D1] https://example.com/a.css')
  })

  it('gives the competitors document the search results as sources', async () => {
    const queries: string[] = []
    const d = deps(async (q) => {
      queries.push(q)
      return [{ title: 'Rival', url: 'https://rival.com/', snippet: 'Hosts agents too' }]
    })
    await writeDocuments({ ...d.input, kinds: ['competitors'] })
    expect(queries.length).toBeGreaterThan(0)
    expect(d.prompts[0]).toContain('[S1] https://rival.com/')
    expect(d.outcomes[0]).toMatchObject({ state: 'ready' })
  })

  it('records a failure and goes on to the next document', async () => {
    const d = deps()
    let first = true
    const generate = async (p: { message: string; system: string }) => {
      if (first) {
        first = false
        throw new Error('model refused')
      }
      return d.input.generate(p)
    }
    await writeDocuments({ ...d.input, generate, kinds: ['product', 'brand-voice'] })
    expect(d.outcomes.map((o) => [o.kind, o.state, o.error ?? null])).toEqual([
      ['product', 'failed', 'model refused'],
      ['brand-voice', 'ready', null],
    ])
  })
})

describe('competitorQueries', () => {
  it('searches by what the product does, never by its bare name, which other products may share', () => {
    const home: SourcePage = {
      ...pages[0]!,
      url: 'https://www.getloopscale.com/',
      title: 'LoopScale: everything your AI agent needs to go online',
      description: 'LoopScale is a platform for AI agents. It puts your agent online.',
      headings: [{ level: 1, text: 'Put your AI agent online.' }],
    }
    const queries = competitorQueries('https://www.getloopscale.com/', [home])
    expect(queries).toEqual([
      'Put your AI agent online',
      'Put your AI agent online alternatives',
      'everything your AI agent needs to go online',
      'a platform for AI agents',
    ])
    expect(queries.some((q) => /^loopscale\b/i.test(q))).toBe(false)
  })
})
