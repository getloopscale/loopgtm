import { load } from 'cheerio'

/** The pages a sitemap lists, and the child sitemaps a sitemap index points to. */
export function parseSitemap(xml: string): { pages: string[]; sitemaps: string[] } {
  const $ = load(xml, { xml: true })
  const locs = (selector: string) =>
    $(selector)
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean)
  return { pages: locs('urlset > url > loc'), sitemaps: locs('sitemapindex > sitemap > loc') }
}

/** The sitemaps `robots.txt` declares, or the conventional `/sitemap.xml` when it declares none. */
export function sitemapLocations(siteUrl: string, robotsTxt: string): string[] {
  const declared = robotsTxt
    .split('\n')
    .map((line) => /^\s*sitemap\s*:\s*(\S+)/i.exec(line)?.[1])
    .filter((url): url is string => Boolean(url))
  return declared.length > 0 ? declared : [new URL('/sitemap.xml', siteUrl).href]
}
