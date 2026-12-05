/** Reads RSS 2.0, RSS 1.0 and Atom with cheerio's XML mode; no feed library is needed for this. */
import * as cheerio from 'cheerio'

export type FeedItem = { title: string; url: string; publishedAt: Date | null; summary: string }

const SUMMARY_CHARS = 500

/** Text without markup, on one line. */
const plain = (html: string) =>
  cheerio.load(html).root().text().replace(/\s+/g, ' ').trim().slice(0, SUMMARY_CHARS)

const date = (text: string) => {
  const time = Date.parse(text.trim())
  return Number.isNaN(time) ? null : new Date(time)
}

export function parseFeed(xml: string): FeedItem[] {
  const $ = cheerio.load(xml, { xml: true })
  const items: FeedItem[] = []
  if ($('rss, rdf\\:RDF').length) {
    $('item').each((_, el) => {
      const item = $(el)
      const title = item.children('title').first().text().trim()
      const url = item.children('link').first().text().trim()
      if (!title || !url) return
      items.push({
        title,
        url,
        publishedAt: date(item.children('pubDate, dc\\:date').first().text()),
        summary: plain(item.children('description, content\\:encoded').first().text()),
      })
    })
    return items
  }
  if ($('feed').length) {
    $('entry').each((_, el) => {
      const entry = $(el)
      const title = entry.children('title').first().text().trim()
      const links = entry.children('link')
      const alternate = links.filter((_, l) => ($(l).attr('rel') ?? 'alternate') === 'alternate')
      const url = (alternate.first().attr('href') ?? '').trim()
      if (!title || !url) return
      items.push({
        title,
        url,
        publishedAt: date(entry.children('published, updated').first().text()),
        summary: plain(entry.children('summary, content').first().text()),
      })
    })
    return items
  }
  const first = ($.root().children().first().prop('tagName') ?? 'nothing').toLowerCase()
  throw new Error(`Not an RSS or Atom feed: the document starts with <${first}>`)
}
