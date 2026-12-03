import { describe, expect, it } from 'vitest'

import { checkCitations, linkCitations } from './citations'
import { DOCUMENT_KINDS } from './kinds'
import { sourcePack, type SourcePage } from './sources'
import { staleSources } from './stale'
import { writeDocument } from './writer'

const page = (n: number, extra: Partial<SourcePage> = {}): SourcePage => ({
  url: `https://example.com/p${n}`,
  status: 200,
  title: `Page ${n}`,
  description: `About ${n}`,
  headings: [{ level: 1, text: `Heading ${n}` }],
  text: `Text of page ${n}. `.repeat(3),
  contentHash: `hash-${n}`,
  ...extra,
})

describe('the six documents', () => {
  it('are product, marketing strategy, competitors, brand voice, content strategy and design guide', () => {
    expect(DOCUMENT_KINDS.map((k) => k.kind)).toEqual([
      'product',
      'marketing-strategy',
      'competitors',
      'brand-voice',
      'content-strategy',
      'design-guide',
    ])
  })
})

describe('sourcePack', () => {
  it('numbers the pages that answered 200 and leaves out the rest', () => {
    const pack = sourcePack({
      pages: [page(1), page(2, { status: 404 }), page(3, { status: null })],
    })
    expect(pack.sources.map((s) => [s.ref, s.url])).toEqual([['P1', 'https://example.com/p1']])
    expect(pack.text).toContain('[P1] https://example.com/p1')
    expect(pack.text).toContain('Heading 1')
  })

  it('cuts long pages so the pack stays within its budget', () => {
    const long = page(1, { text: 'word '.repeat(50_000) })
    const pack = sourcePack({ pages: [long, page(2)], maxChars: 4_000 })
    expect(pack.text.length).toBeLessThanOrEqual(4_000)
    expect(pack.sources.map((s) => s.ref)).toEqual(['P1', 'P2'])
  })

  it('numbers search results and stylesheets after the pages, with their own letters', () => {
    const pack = sourcePack({
      pages: [page(1)],
      search: [{ url: 'https://rival.com/', title: 'Rival', snippet: 'A rival' }],
      styles: [{ url: 'https://example.com/a.css', summary: 'colors: #111415' }],
    })
    expect(pack.sources.map((s) => s.ref)).toEqual(['P1', 'S1', 'D1'])
  })
})

describe('checkCitations', () => {
  const refs = new Set(['P1', 'P2', 'S1'])

  it('accepts a document where every claim cites a source', () => {
    const md = [
      '# Product',
      '',
      'LoopScale hosts agents [P1].',
      '- Pricing starts free [P2][S1].',
      '| Plan | Price |',
      '| --- | --- |',
      '| Hobby | Free [P2] |',
      'Plan: publish two posts a week.',
      'Gap: the site does not state a refund policy.',
    ].join('\n')
    expect(checkCitations(md, refs)).toEqual([])
  })

  it('names each line that makes a claim without a source, and each unknown source', () => {
    const md = ['# Product', 'LoopScale hosts agents.', 'It is fast [P9].'].join('\n')
    expect(checkCitations(md, refs)).toEqual([
      'Line 2 makes a claim without a source: "LoopScale hosts agents."',
      'Line 3 cites P9, which is not one of the sources',
    ])
  })

  it('refuses an empty document', () => {
    expect(checkCitations('# Product\n', refs)).toEqual(['The document has no content'])
  })
})

describe('linkCitations', () => {
  it('turns each reference into a link and lists the sources used', () => {
    const sources = [
      { ref: 'P1', url: 'https://example.com/p1', contentHash: 'h1' },
      { ref: 'P2', url: 'https://example.com/p2', contentHash: 'h2' },
    ]
    const linked = linkCitations('Hosts agents [P1].', sources)
    expect(linked.markdown).toBe('Hosts agents [[P1]](https://example.com/p1).')
    expect(linked.cited).toEqual([sources[0]])
  })
})

describe('writeDocument', () => {
  it('asks the model for the document and keeps the hashes of the pages it cites', async () => {
    const prompts: string[] = []
    const doc = await writeDocument({
      kind: 'product',
      pack: sourcePack({ pages: [page(1), page(2)] }),
      generate: async ({ message }) => {
        prompts.push(message)
        return { markdown: '# Product\n\nHosts agents [P2].', model: 'm', cost: 0.01 }
      },
    })
    expect(prompts[0]).toContain('[P1] https://example.com/p1')
    expect(doc.content).toBe('# Product\n\nHosts agents [[P2]](https://example.com/p2).')
    expect(doc.sourceHashes).toEqual({ 'https://example.com/p2': 'hash-2' })
    expect(doc.sources).toEqual([{ ref: 'P2', url: 'https://example.com/p2' }])
  })
})

describe('staleSources', () => {
  it('lists the cited pages whose content changed or disappeared since the document was written', () => {
    const current = new Map([
      ['https://example.com/p1', 'hash-1'],
      ['https://example.com/p2', 'hash-2b'],
    ])
    const doc = {
      'https://example.com/p1': 'hash-1',
      'https://example.com/p2': 'hash-2',
      'https://example.com/p3': 'hash-3',
    }
    expect(staleSources(doc, current)).toEqual(['https://example.com/p2', 'https://example.com/p3'])
  })
})
