import { describe, expect, it } from 'vitest'

import { pageSpeed, PageSpeedError } from './pagespeed'

const body = {
  lighthouseResult: {
    categories: {
      performance: { score: 0.91 },
      accessibility: { score: 1 },
      'best-practices': { score: 0.96 },
      seo: { score: 0.92 },
    },
    audits: {
      'largest-contentful-paint': { numericValue: 2140.4 },
      'cumulative-layout-shift': { numericValue: 0.012 },
      'total-blocking-time': { numericValue: 80 },
    },
  },
}

describe('pageSpeed', () => {
  it('asks for the four categories with the key and reads the scores and the main timings', async () => {
    const asked: string[] = []
    const result = await pageSpeed('https://site.example/a', {
      key: 'k',
      fetch: async (url) => {
        asked.push(url)
        return Response.json(body)
      },
    })
    const url = new URL(asked[0]!)
    expect(url.searchParams.get('url')).toBe('https://site.example/a')
    expect(url.searchParams.get('key')).toBe('k')
    expect(url.searchParams.get('strategy')).toBe('mobile')
    expect(url.searchParams.getAll('category')).toEqual([
      'performance',
      'accessibility',
      'best-practices',
      'seo',
    ])
    expect(result).toEqual({
      performance: 91,
      accessibility: 100,
      bestPractices: 96,
      seo: 92,
      lcpMs: 2140,
      cls: 0.012,
      tbtMs: 80,
    })
  })

  it('fails with the API message, so a quota error says it is a quota error', async () => {
    const call = pageSpeed('https://site.example/', {
      key: 'k',
      fetch: async () =>
        Response.json({ error: { code: 429, message: 'Quota exceeded' } }, { status: 429 }),
    })
    await expect(call).rejects.toThrow(PageSpeedError)
    await expect(call).rejects.toThrow(/429: Quota exceeded/)
  })
})
