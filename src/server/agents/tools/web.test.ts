import { describe, expect, it } from 'vitest'

import { CRAWL_PAGE_LIMIT, webTools } from './web'

const names = (env: Record<string, string | undefined>) => webTools(env).map((t) => t.name)

describe('the web tools of the chat agent', () => {
  it('offers search, page reading and crawling when Firecrawl is configured', () => {
    expect(names({ FIRECRAWL_API_KEY: 'fc-test' })).toEqual([
      'web_search',
      'firecrawl_scrape',
      'firecrawl_crawl',
    ])
  })

  it('leaves the Firecrawl tools out without a key', () => {
    expect(names({ LOOPZERO_SEARCH: 'off' })).toEqual([])
  })

  it('refuses a crawl above the page limit before calling Firecrawl', async () => {
    const crawl = webTools({ FIRECRAWL_API_KEY: 'fc-test' }).find(
      (t) => t.name === 'firecrawl_crawl',
    )

    await expect(
      Promise.resolve().then(() =>
        crawl?.handler({ url: 'https://example.com', limit: CRAWL_PAGE_LIMIT + 1 }),
      ),
    ).rejects.toThrow(/too_big/)
  })
})
