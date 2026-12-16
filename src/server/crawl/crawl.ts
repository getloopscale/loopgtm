import { createHash } from 'node:crypto'

import type { Heading } from '../db/schema'
import { extractPage } from './extract'
import { parseSitemap, sitemapLocations } from './sitemap'
import { inSite } from '../../shared/site'

/** How the crawler fetches. In production it is LoopZero's `screenedFetch`, which blocks private hosts. */
export type FetchPage = (url: string) => Promise<Response>

export type SavedPage = {
  url: string
  status: number | null
  title: string | null
  description: string | null
  headings: Heading[]
  text: string
  error: string | null
  contentHash: string
  /** `failed` means the fetch itself failed; the store keeps what the page said before. */
  change: 'new' | 'changed' | 'unchanged' | 'failed'
}

/** Where crawled pages go. The Postgres store is `pg-store.ts`; tests use an in-memory one. */
export interface PageStore {
  existingHashes(projectId: string): Promise<Map<string, string>>
  savePages(projectId: string, pages: SavedPage[]): Promise<void>
  /** Deletes the stored pages whose address is not in `keep`; returns how many went. */
  removeMissing(projectId: string, keep: string[]): Promise<number>
}

export type CrawlResult = {
  found: number
  new: number
  changed: number
  unchanged: number
  failed: number
  /** Stored pages the sitemap no longer lists, removed from the store. */
  removed: number
}

/** Thrown when no sitemap of the site could be read, so there is nothing to crawl. */
export class NoSitemapError extends Error {
  constructor(siteUrl: string, detail: string) {
    super(`No sitemap could be read for ${siteUrl}: ${detail}`)
    this.name = 'NoSitemapError'
  }
}

/** Sitemap indexes can nest; this many levels is far more than any real site uses. */
const MAX_SITEMAP_DEPTH = 3
/** Pages fetched at once, low enough to never look like an attack on a small site. */
const CONCURRENCY = 4

async function readText(fetch: FetchPage, url: string): Promise<string | undefined> {
  try {
    const res = await fetch(url)
    return res.ok ? await res.text() : undefined
  } catch {
    return undefined
  }
}

/** Every page URL the site's sitemaps list, limited to the site's own pages (its path, when it has one). */
export async function sitemapPages(siteUrl: string, fetch: FetchPage): Promise<string[]> {
  const robots = (await readText(fetch, new URL('/robots.txt', siteUrl).href)) ?? ''
  let queue = sitemapLocations(siteUrl, robots)
  const pages = new Set<string>()
  let readAny = false
  for (let depth = 0; depth < MAX_SITEMAP_DEPTH && queue.length > 0; depth++) {
    const next: string[] = []
    for (const sitemapUrl of queue) {
      const xml = await readText(fetch, sitemapUrl)
      if (xml === undefined) continue
      readAny = true
      const parsed = parseSitemap(xml)
      for (const page of parsed.pages) if (inSite(siteUrl, page)) pages.add(page)
      next.push(...parsed.sitemaps)
    }
    queue = next
  }
  if (!readAny)
    throw new NoSitemapError(siteUrl, `tried ${sitemapLocations(siteUrl, robots).join(', ')}`)
  return [...pages]
}

function hashOf(page: Omit<SavedPage, 'contentHash' | 'change'>): string {
  const { status, title, description, headings, text, error } = page
  return createHash('sha256')
    .update(JSON.stringify({ status, title, description, headings, text, error }))
    .digest('hex')
}

async function fetchPage(
  fetch: FetchPage,
  url: string,
): Promise<Omit<SavedPage, 'contentHash' | 'change'>> {
  try {
    const res = await fetch(url)
    const body = res.ok ? await res.text() : ''
    // Some servers label HTML as text/plain, so the body decides, not only the header.
    const isHtml =
      (res.headers.get('content-type') ?? '').includes('html') || body.trimStart().startsWith('<')
    const extracted = isHtml
      ? extractPage(body)
      : { title: null, description: null, headings: [], text: '' }
    return { url, status: res.status, ...extracted, error: null }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    return { url, status: null, title: null, description: null, headings: [], text: '', error }
  }
}

/**
 * Reads the site's sitemap, fetches every page on it and stores what each one says. A page whose
 * content hash did not change since the last crawl is counted as unchanged. A stored page the
 * sitemap no longer lists is removed: the site took it down, and documents and bots read the store,
 * so a removed pricing page would otherwise keep being quoted.
 */
export async function crawlSite(args: {
  projectId: string
  siteUrl: string
  fetch: FetchPage
  store: PageStore
}): Promise<CrawlResult> {
  const { projectId, siteUrl, fetch, store } = args
  const urls = await sitemapPages(siteUrl, fetch)
  const known = await store.existingHashes(projectId)
  const saved: SavedPage[] = []
  for (let i = 0; i < urls.length; i += CONCURRENCY) {
    const batch = await Promise.all(urls.slice(i, i + CONCURRENCY).map((u) => fetchPage(fetch, u)))
    for (const page of batch) {
      const contentHash = hashOf(page)
      const before = known.get(page.url)
      const change =
        page.error !== null
          ? 'failed'
          : before === undefined
            ? 'new'
            : before === contentHash
              ? 'unchanged'
              : 'changed'
      saved.push({ ...page, contentHash, change })
    }
  }
  await store.savePages(projectId, saved)
  // An empty sitemap is more likely a broken build than a site with no pages: keep what is stored.
  const removed = urls.length ? await store.removeMissing(projectId, urls) : 0
  return {
    found: saved.length,
    new: saved.filter((p) => p.change === 'new').length,
    changed: saved.filter((p) => p.change === 'changed').length,
    unchanged: saved.filter((p) => p.change === 'unchanged').length,
    failed: saved.filter((p) => p.change === 'failed').length,
    removed,
  }
}
