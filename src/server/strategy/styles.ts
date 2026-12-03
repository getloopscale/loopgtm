import { load } from 'cheerio'

import type { FetchPage } from '../crawl/crawl'
import type { Stylesheet } from './sources'

const COLOR_SOURCE = String.raw`#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\([^)]*\)|oklch\([^)]*\)|hsla?\([^)]*\)`
/** `IS_COLOR` tests one value; a global regex would carry `lastIndex` from one test to the next. */
const IS_COLOR = new RegExp(COLOR_SOURCE, 'i')
/** A stylesheet is long; what describes the brand fits in far less. */
const MAX_SUMMARY = 2_000

/** What a design guide needs from a stylesheet: its variables, its colours by use and its typefaces. */
export function summarizeCss(css: string): string {
  const variables = [...css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)]
    .map(([, name, value]) => `${name}: ${value!.trim()}`)
    .filter((line) => IS_COLOR.test(line) || /font|radius|space|size/i.test(line))
  const counts = new Map<string, number>()
  for (const [color] of css.matchAll(new RegExp(COLOR_SOURCE, 'gi'))) {
    const key = color.toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const colours = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([c, n]) => `${c} (${n})`)
  const fonts = [
    ...new Set(
      [...css.matchAll(/font-family\s*:\s*([^;}]+)/g)].map(([, f]) =>
        f!.trim().replace(/\s*,\s*/g, ', '),
      ),
    ),
  ]
  return [
    variables.length > 0 && `Variables: ${variables.slice(0, 40).join('; ')}`,
    colours.length > 0 && `Colours by use: ${colours.join(', ')}`,
    fonts.length > 0 && `Font families: ${fonts.slice(0, 8).join(' | ')}`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_SUMMARY)
}

/**
 * The stylesheets the home page loads from its own site, plus its inline styles (under the page's
 * own URL). A stylesheet on another host is a library or a font service, not the brand.
 */
export async function collectStyles(siteUrl: string, fetch: FetchPage): Promise<Stylesheet[]> {
  const origin = new URL(siteUrl).origin
  const home = await fetch(siteUrl)
  if (!home.ok) throw new Error(`The home page ${siteUrl} answered ${home.status}`)
  const $ = load(await home.text())
  const hrefs = $('link[rel~="stylesheet"]')
    .map((_, el) => $(el).attr('href'))
    .get()
    .map((href) => new URL(href, siteUrl))
    .filter((url) => url.origin === origin)
    .map((url) => url.href)
  const styles: Stylesheet[] = []
  for (const href of [...new Set(hrefs)].slice(0, 6)) {
    const res = await fetch(href)
    if (!res.ok) continue
    const summary = summarizeCss(await res.text())
    if (summary) styles.push({ url: href, summary })
  }
  const inline = summarizeCss($('style').text())
  if (inline) styles.push({ url: siteUrl, summary: inline })
  return styles
}
