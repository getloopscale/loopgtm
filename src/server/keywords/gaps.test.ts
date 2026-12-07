import { describe, expect, it } from 'vitest'

import { markGaps, type SitePage } from './gaps'

const page = (url: string, title: string, headings: string[] = [], description = ''): SitePage => ({
  url,
  title,
  description,
  headings: headings.map((text) => ({ level: 2, text })),
})

describe('keyword gaps', () => {
  it('marks a searched keyword with no page and no Google presence as a gap', () => {
    const [row] = markGaps(
      [{ keyword: 'agent hosting', monthlySearches: 880, competition: 'MEDIUM' }],
      [],
      [page('https://x.dev/pricing/', 'Pricing')],
    )
    expect(row).toEqual({
      keyword: 'agent hosting',
      monthlySearches: 880,
      competition: 'MEDIUM',
      page: null,
      searchConsole: null,
      gap: true,
    })
  })

  it('names the page whose title or headings hold every word of the keyword, in any order and case', () => {
    const [row] = markGaps(
      [{ keyword: 'hosting for AI agents', monthlySearches: 90, competition: 'LOW' }],
      [],
      [
        page('https://x.dev/', 'Home', ['Run agents']),
        page('https://x.dev/runtime/', 'Runtime', ['Agents hosting, managed', 'Built for AI']),
      ],
    )
    expect(row?.page).toBe('https://x.dev/runtime/')
    expect(row?.gap).toBe(false)
  })

  it('does not count a page that holds only some of the words', () => {
    const [row] = markGaps(
      [{ keyword: 'agent memory database', monthlySearches: 70, competition: null }],
      [],
      [page('https://x.dev/mem/', 'Agent memory')],
    )
    expect(row?.page).toBeNull()
    expect(row?.gap).toBe(true)
  })

  it('takes the Search Console numbers of the same search, and then it is no gap', () => {
    const [row] = markGaps(
      [{ keyword: 'AI agent infrastructure', monthlySearches: 1000, competition: 'HIGH' }],
      [{ query: 'ai agent  infrastructure', clicks: 0, impressions: 40, position: 38.3 }],
      [],
    )
    expect(row?.searchConsole).toEqual({ clicks: 0, impressions: 40, position: 38.3 })
    expect(row?.gap).toBe(false)
  })

  it('never marks a keyword nobody searches as a gap', () => {
    const [row] = markGaps(
      [{ keyword: 'agent sandbox rust', monthlySearches: 0, competition: null }],
      [],
      [],
    )
    expect(row?.gap).toBe(false)
  })
})
