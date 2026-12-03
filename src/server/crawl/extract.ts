import { load } from 'cheerio'

import type { Heading } from '../db/schema'

export type ExtractedPage = {
  title: string | null
  description: string | null
  headings: Heading[]
  text: string
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** What a person reading the page sees: title, meta description, headings in order and body text. */
export function extractPage(html: string): ExtractedPage {
  const $ = load(html)
  $('script, style, noscript, template, svg').remove()
  const title = squash($('head > title').first().text()) || null
  const description = squash($('meta[name="description"]').attr('content') ?? '') || null
  const headings = $('h1, h2, h3, h4, h5, h6')
    .map((_, el) => ({ level: Number(el.tagName.slice(1)), text: squash($(el).text()) }))
    .get()
    .filter((h) => h.text)
  // Block elements end with a space, so the words of adjacent blocks do not run together.
  $('body *').each((_, el) => {
    $(el).append(' ')
  })
  return { title, description, headings, text: squash($('body').text()) }
}
