import { describe, expect, it } from 'vitest'

import { crawlSite, type PageStore, type SavedPage } from './crawl'
import { extractPage } from './extract'
import { sitemapLocations, parseSitemap } from './sitemap'

const SITE = 'https://example.com/'

function page(title: string, body = '<p>Hello</p>') {
  return `<!doctype html><html><head><title>${title}</title>
    <meta name="description" content="About ${title}"></head>
    <body><h1>${title}</h1>${body}<script>ignored()</script></body></html>`
}

function fakeFetch(routes: Record<string, { status?: number; body: string } | Error>) {
  const calls: string[] = []
  const fetch = async (url: string) => {
    calls.push(url)
    const route = routes[url]
    if (route instanceof Error) throw route
    if (!route) return new Response('not found', { status: 404 })
    return new Response(route.body, { status: route.status ?? 200 })
  }
  return { fetch, calls }
}

class MemoryStore implements PageStore {
  rows = new Map<string, SavedPage>()
  async existingHashes() {
    return new Map([...this.rows].map(([url, row]) => [url, row.contentHash]))
  }
  async savePages(_projectId: string, saved: SavedPage[]) {
    for (const row of saved) this.rows.set(row.url, row)
  }
  async removeMissing(_projectId: string, keep: string[]) {
    const gone = [...this.rows.keys()].filter((url) => !keep.includes(url))
    for (const url of gone) this.rows.delete(url)
    return gone.length
  }
}

const sitemap = (urls: string[]) =>
  `<?xml version="1.0"?><urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`

describe('parseSitemap', () => {
  it('lists the pages of a urlset and the child sitemaps of an index', () => {
    expect(parseSitemap(sitemap([`${SITE}a`, `${SITE}b`]))).toEqual({
      pages: [`${SITE}a`, `${SITE}b`],
      sitemaps: [],
    })
    const index = `<sitemapindex><sitemap><loc>${SITE}s1.xml</loc></sitemap></sitemapindex>`
    expect(parseSitemap(index)).toEqual({ pages: [], sitemaps: [`${SITE}s1.xml`] })
  })

  it('reads the sitemaps robots.txt names, and falls back to /sitemap.xml', () => {
    expect(sitemapLocations(SITE, 'User-agent: *\nSitemap: https://example.com/map.xml\n')).toEqual(
      ['https://example.com/map.xml'],
    )
    expect(sitemapLocations(SITE, 'User-agent: *\nDisallow:\n')).toEqual([`${SITE}sitemap.xml`])
  })
})

describe('extractPage', () => {
  it('reads title, description, headings in order and the visible text', () => {
    const html = `<html><head><title> Pricing </title><meta name="description" content="Plans">
      <style>.x{}</style></head><body><h1>Plans</h1><h2>Hobby</h2><p>Free</p><h3>Limits</h3>
      <script>track()</script><noscript>no js</noscript></body></html>`
    expect(extractPage(html)).toEqual({
      title: 'Pricing',
      description: 'Plans',
      headings: [
        { level: 1, text: 'Plans' },
        { level: 2, text: 'Hobby' },
        { level: 3, text: 'Limits' },
      ],
      text: 'Plans Hobby Free Limits',
    })
  })

  it('returns null for a missing title or description', () => {
    expect(extractPage('<html><body><p>x</p></body></html>')).toMatchObject({
      title: null,
      description: null,
    })
  })
})

describe('crawlSite', () => {
  const urls = [`${SITE}`, `${SITE}pricing`, `${SITE}gone`, `${SITE}broken`]
  const routes = {
    [`${SITE}robots.txt`]: { body: 'User-agent: *\n' },
    [`${SITE}sitemap.xml`]: { body: sitemap([...urls, 'https://other.com/x']) },
    [SITE]: { body: page('Home') },
    [`${SITE}pricing`]: { body: page('Pricing') },
    [`${SITE}gone`]: { status: 404, body: 'missing' },
    [`${SITE}broken`]: new Error('connection reset'),
  }

  it('stores every page of the sitemap with its status, title, description, headings and text', async () => {
    const store = new MemoryStore()
    const { fetch } = fakeFetch(routes)
    const result = await crawlSite({ projectId: 'p', siteUrl: SITE, fetch, store })

    expect(result).toEqual({ found: 4, new: 3, changed: 0, unchanged: 0, failed: 1, removed: 0 })
    expect([...store.rows.keys()].sort()).toEqual([...urls].sort())
    expect(store.rows.get(`${SITE}pricing`)).toMatchObject({
      status: 200,
      title: 'Pricing',
      description: 'About Pricing',
      headings: [{ level: 1, text: 'Pricing' }],
      text: 'Pricing Hello',
      error: null,
      change: 'new',
    })
    expect(store.rows.get(`${SITE}gone`)).toMatchObject({ status: 404, error: null })
    expect(store.rows.get(`${SITE}broken`)).toMatchObject({
      status: null,
      error: 'connection reset',
      change: 'failed',
    })
  })

  it('on a second crawl, updates only the pages that changed', async () => {
    const store = new MemoryStore()
    await crawlSite({ projectId: 'p', siteUrl: SITE, fetch: fakeFetch(routes).fetch, store })

    const changed = { ...routes, [`${SITE}pricing`]: { body: page('Pricing', '<p>New plan</p>') } }
    const saved: SavedPage[] = []
    const watching: PageStore = {
      existingHashes: () => store.existingHashes(),
      removeMissing: (id, keep) => store.removeMissing(id, keep),
      savePages: async (id, rows) => {
        saved.push(...rows)
        await store.savePages(id, rows)
      },
    }
    const result = await crawlSite({
      projectId: 'p',
      siteUrl: SITE,
      fetch: fakeFetch(changed).fetch,
      store: watching,
    })

    expect(result).toEqual({ found: 4, new: 0, changed: 1, unchanged: 2, failed: 1, removed: 0 })
    expect(saved.filter((r) => r.change !== 'unchanged').map((r) => r.url)).toEqual([
      `${SITE}pricing`,
      `${SITE}broken`,
    ])
    expect(store.rows.get(`${SITE}pricing`)?.text).toBe('Pricing New plan')
  })

  it('drops a page the sitemap no longer lists, so nothing keeps reading a page the site removed', async () => {
    const store = new MemoryStore()
    await crawlSite({ projectId: 'p', siteUrl: SITE, fetch: fakeFetch(routes).fetch, store })
    const without = {
      ...routes,
      [`${SITE}sitemap.xml`]: { body: sitemap(urls.filter((u) => u !== `${SITE}pricing`)) },
    }

    const result = await crawlSite({
      projectId: 'p',
      siteUrl: SITE,
      fetch: fakeFetch(without).fetch,
      store,
    })

    expect(result.removed).toBe(1)
    expect(store.rows.has(`${SITE}pricing`)).toBe(false)
    expect(store.rows.has(SITE)).toBe(true)
  })

  it('removes nothing when the sitemap cannot be read', async () => {
    const store = new MemoryStore()
    await crawlSite({ projectId: 'p', siteUrl: SITE, fetch: fakeFetch(routes).fetch, store })
    const { fetch } = fakeFetch({ [`${SITE}robots.txt`]: { body: '' } })

    await expect(crawlSite({ projectId: 'p', siteUrl: SITE, fetch, store })).rejects.toThrow()

    expect(store.rows.size).toBe(4)
  })

  it('crawls only the pages under the path of a product that shares its host', async () => {
    const product = `${SITE}loopgtm/`
    const store = new MemoryStore()
    const { fetch } = fakeFetch({
      [`${SITE}robots.txt`]: { body: 'User-agent: *\n' },
      [`${SITE}sitemap.xml`]: {
        body: sitemap([SITE, `${SITE}pricing`, product, `${product}setup/`, `${SITE}loopgtm-old/`]),
      },
      [product]: { body: page('LoopGTM') },
      [`${product}setup/`]: { body: page('Setup') },
    })

    await crawlSite({ projectId: 'p', siteUrl: product, fetch, store })

    expect([...store.rows.keys()].sort()).toEqual([product, `${product}setup/`])
  })

  it('fails loudly when the site has no readable sitemap', async () => {
    const { fetch } = fakeFetch({ [`${SITE}robots.txt`]: { body: '' } })
    await expect(
      crawlSite({ projectId: 'p', siteUrl: SITE, fetch, store: new MemoryStore() }),
    ).rejects.toThrow(/no sitemap/i)
  })
})
