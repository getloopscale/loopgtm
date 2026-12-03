import { load } from 'cheerio'

import { sitemapPages, type FetchPage } from '../crawl/crawl'

export type FindingKind =
  | 'bad_status'
  | 'missing_title'
  | 'duplicate_title'
  | 'long_title'
  | 'missing_description'
  | 'long_description'
  | 'duplicate_description'
  | 'missing_h1'
  | 'multiple_h1'
  | 'duplicate_h1'
  | 'missing_canonical'
  | 'image_missing_alt'
  | 'broken_link'
  | 'outside_sitemap'

/**
 * Lengths past which search results usually cut the text. Google cuts by pixel width, not by
 * characters, so these are the usual rule of thumb, not an exact limit.
 */
const MAX_TITLE = 60
const MAX_DESCRIPTION = 160

export type AuditFinding = {
  pageUrl: string
  kind: FindingKind
  /** What is wrong, with the values that show it. */
  detail: string
  /** The change that removes the finding, specific enough for a pull request or a CMS edit. */
  fix: string
}

export type SeoFacts = {
  title: string | null
  description: string | null
  h1: string[]
  canonical: string | null
  /** Images with no alt attribute at all. An empty alt marks a decorative image and is correct. */
  imagesMissingAlt: string[]
  /** Every http(s) link on the page, absolute and without the fragment, in order, once each. */
  links: string[]
}

/** Pages and link targets fetched at once. */
const CONCURRENCY = 4
/**
 * Answers that mean the site refused a robot, not that the page is missing: npm, for one, answers 403
 * to every request without a browser. These links are listed as unverified, never as broken.
 */
const REFUSED_ROBOT = new Set([401, 403, 429, 999])
/** Cloudflare rewrites e-mail addresses into this path, and a script restores them in the browser. */
const CLOUDFLARE_EMAIL = '/cdn-cgi/l/email-protection'
/** Link targets checked per audit; a site with more gets the first ones and a note. */
const MAX_LINKS_CHECKED = 400

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

function absolute(href: string, base: string): string | null {
  try {
    const url = new URL(href, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

export function seoFacts(html: string, pageUrl: string): SeoFacts {
  const $ = load(html)
  const links: string[] = []
  $('a[href]').each((_, el) => {
    const url = absolute($(el).attr('href')!, pageUrl)
    if (url && !links.includes(url) && new URL(url).pathname !== CLOUDFLARE_EMAIL) links.push(url)
  })
  const canonicalHref = $('link[rel="canonical"]').attr('href')
  return {
    title: squash($('head > title').first().text()) || null,
    description: squash($('meta[name="description"]').attr('content') ?? '') || null,
    h1: $('h1')
      .map((_, el) => squash($(el).text()))
      .get()
      .filter(Boolean),
    canonical: canonicalHref ? absolute(canonicalHref, pageUrl) : null,
    imagesMissingAlt: $('img:not([alt])')
      .map((_, el) => absolute($(el).attr('src') ?? '', pageUrl) ?? $(el).attr('src') ?? '(no src)')
      .get(),
    links,
  }
}

type AuditedPage = {
  url: string
  status: number | null
  error: string | null
  facts: SeoFacts | null
}

async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    out.push(...(await Promise.all(items.slice(i, i + CONCURRENCY).map(run))))
  }
  return out
}

async function auditPage(fetch: FetchPage, url: string): Promise<AuditedPage> {
  try {
    const res = await fetch(url)
    if (!res.ok) return { url, status: res.status, error: null, facts: null }
    return { url, status: res.status, error: null, facts: seoFacts(await res.text(), url) }
  } catch (err) {
    return {
      url,
      status: null,
      error: err instanceof Error ? err.message : String(err),
      facts: null,
    }
  }
}

/** The status a link target answers with, or the error that stopped the request. */
async function linkStatus(fetch: FetchPage, url: string): Promise<number | string> {
  try {
    const res = await fetch(url)
    // The body is not needed; cancel it so the connection is freed.
    await res.body?.cancel()
    return res.status
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

const listOthers = (urls: string[], self: string) =>
  urls
    .filter((u) => u !== self)
    .slice(0, 5)
    .join(', ')

/** Adds one finding per page that shares a value with another page. */
function duplicates(
  pages: AuditedPage[],
  value: (p: AuditedPage) => string | null | undefined,
  kind: FindingKind,
  what: string,
  out: AuditFinding[],
) {
  const byValue = new Map<string, string[]>()
  for (const page of pages) {
    const v = value(page)
    if (v) byValue.set(v, [...(byValue.get(v) ?? []), page.url])
  }
  for (const [v, urls] of byValue) {
    if (urls.length < 2) continue
    for (const url of urls) {
      out.push({
        pageUrl: url,
        kind,
        detail: `The ${what} "${v}" is also on ${listOthers(urls, url)}.`,
        fix: `Write a ${what} for this page that says what only this page offers.`,
      })
    }
  }
}

/**
 * Fetches every page in the site's sitemap and lists what a search engine would hold against each
 * one, then checks every link target once. Nothing on the site changes.
 */
export async function auditSite(args: { siteUrl: string; fetch: FetchPage }) {
  const { siteUrl, fetch } = args
  const origin = new URL(siteUrl).origin
  const urls = await sitemapPages(siteUrl, fetch)
  const inSitemap = new Set(urls)
  const audited = await inBatches(urls, (u) => auditPage(fetch, u))
  const findings: AuditFinding[] = []

  for (const page of audited) {
    if (page.status !== 200) {
      findings.push({
        pageUrl: page.url,
        kind: 'bad_status',
        detail: page.status
          ? `The page answers ${page.status}.`
          : `The page could not be fetched: ${page.error}.`,
        fix:
          page.status && page.status >= 300 && page.status < 400
            ? 'List the final address in the sitemap instead of the one that redirects.'
            : 'Bring the page back, or remove it from the sitemap and redirect its address to the closest page.',
      })
    }
  }
  const ok = audited.filter((p): p is AuditedPage & { facts: SeoFacts } => p.facts !== null)
  for (const { url, facts } of ok) {
    if (!facts.title) {
      findings.push({
        pageUrl: url,
        kind: 'missing_title',
        detail: 'The page has no <title>.',
        fix: 'Add a <title> of about 50 to 60 characters that names what the page offers.',
      })
    }
    if (facts.title && facts.title.length > MAX_TITLE) {
      findings.push({
        pageUrl: url,
        kind: 'long_title',
        detail: `The title has ${facts.title.length} characters: "${facts.title}".`,
        fix: `Shorten the <title> to about ${MAX_TITLE} characters, keeping what the page offers first; search results usually cut a longer one.`,
      })
    }
    if (facts.description && facts.description.length > MAX_DESCRIPTION) {
      findings.push({
        pageUrl: url,
        kind: 'long_description',
        detail: `The meta description has ${facts.description.length} characters: "${facts.description}".`,
        fix: `Shorten the meta description to about 150 characters, under ${MAX_DESCRIPTION}; search results usually cut a longer one.`,
      })
    }
    if (!facts.description) {
      findings.push({
        pageUrl: url,
        kind: 'missing_description',
        detail: 'The page has no meta description.',
        fix: 'Add a <meta name="description"> of about 150 characters that says why someone should open the page.',
      })
    }
    if (facts.h1.length === 0) {
      findings.push({
        pageUrl: url,
        kind: 'missing_h1',
        detail: 'The page has no <h1>.',
        fix: 'Make the main heading of the page an <h1>.',
      })
    } else if (facts.h1.length > 1) {
      findings.push({
        pageUrl: url,
        kind: 'multiple_h1',
        detail: `The page has ${facts.h1.length} <h1> headings: ${facts.h1.map((h) => `"${h}"`).join(', ')}.`,
        fix: 'Keep one <h1> for the main heading and make the others <h2>.',
      })
    }
    if (!facts.canonical) {
      findings.push({
        pageUrl: url,
        kind: 'missing_canonical',
        detail: 'The page has no <link rel="canonical">.',
        fix: `Add <link rel="canonical" href="${url}"> to the page head.`,
      })
    }
    if (facts.imagesMissingAlt.length > 0) {
      findings.push({
        pageUrl: url,
        kind: 'image_missing_alt',
        detail: `${facts.imagesMissingAlt.length} image(s) have no alt attribute: ${facts.imagesMissingAlt.slice(0, 5).join(', ')}.`,
        fix: 'Describe each image in its alt attribute, or set alt="" when the image is only decoration.',
      })
    }
  }
  duplicates(ok, (p) => p.facts?.title, 'duplicate_title', 'title', findings)
  duplicates(ok, (p) => p.facts?.description, 'duplicate_description', 'description', findings)
  duplicates(ok, (p) => p.facts?.h1[0], 'duplicate_h1', 'H1', findings)

  // Link targets: the status of a sitemap page is already known; everything else is fetched once.
  const known = new Map<string, number | string>(
    audited.map((p) => [p.url, p.status ?? p.error ?? 'failed']),
  )
  const targets = [...new Set(ok.flatMap((p) => p.facts.links))].filter((u) => !known.has(u))
  const checked = targets.slice(0, MAX_LINKS_CHECKED)
  const statuses = await inBatches(checked, async (u) => [u, await linkStatus(fetch, u)] as const)
  for (const [u, s] of statuses) known.set(u, s)

  const linksUnverified: { url: string; status: number }[] = []
  for (const [u, s] of statuses) {
    if (typeof s === 'number' && REFUSED_ROBOT.has(s)) linksUnverified.push({ url: u, status: s })
  }
  const reportedOutside = new Set<string>()
  for (const { url, facts } of ok) {
    for (const link of facts.links) {
      const status = known.get(link)
      if (status === undefined) continue
      if (typeof status === 'number' && REFUSED_ROBOT.has(status)) continue
      const broken = typeof status === 'string' || status >= 400
      if (broken) {
        findings.push({
          pageUrl: url,
          kind: 'broken_link',
          detail: `The link to ${link} ${typeof status === 'number' ? `answers ${status}` : `fails: ${status}`}.`,
          fix: `Point the link to ${link} at a page that exists, or remove it.`,
        })
      } else if (
        new URL(link).origin === origin &&
        !inSitemap.has(link) &&
        status === 200 &&
        !reportedOutside.has(link)
      ) {
        reportedOutside.add(link)
        findings.push({
          pageUrl: url,
          kind: 'outside_sitemap',
          detail: `It links to ${link}, which answers 200 and is not in the sitemap.`,
          fix: `Add ${link} to the sitemap, or mark it noindex if it should stay out of search.`,
        })
      }
    }
  }
  return {
    pages: urls.length,
    linksChecked: checked.length,
    linksSkipped: targets.length - checked.length,
    linksUnverified,
    findings,
  }
}
