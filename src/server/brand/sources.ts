import { load } from 'cheerio'

import type { FetchPage } from '../crawl/crawl'
import { readSiteStyles } from '../strategy/styles'

/** The custom properties one selector sets, in one colour scheme. */
export type VariableGroup = {
  selector: string
  /** `dark` when the selector names a dark theme or sits inside `prefers-color-scheme: dark`. */
  scheme: 'light' | 'dark'
  /** The `@media` condition around the rule, or null at the top level. */
  media: string | null
  /** Colours resolved to `#RRGGBB` (through `var()` too); font stacks as written. */
  variables: Record<string, string>
}

export type FontFaceSource = {
  family: string
  url: string
  format: 'woff2' | 'ttf' | 'otf'
  weight: string
  style: 'normal' | 'italic'
}

/** A file the site may use as its logo. `svg` holds the markup of an SVG drawn inline in the page. */
export type LogoCandidate = {
  id: string
  source: 'header' | 'icon' | 'og-image'
  url?: string
  svg?: string
  /** What the page says about it: alt text, class or rel, for the model to choose by. */
  hint: string
}

/** What the site says about its brand, read from the home page and the stylesheets it loads. */
export type BrandSources = {
  siteUrl: string
  groups: VariableGroup[]
  /** Every colour the site's CSS writes, as `#RRGGBB`. A generated palette may use only these. */
  colors: string[]
  /** Whether some group sets colours for a dark scheme; when not, the dark palette is derived. */
  hasDarkPalette: boolean
  /** `@font-face` files on the site's own origin. */
  fontFaces: FontFaceSource[]
  /** `@font-face` files on other hosts, named only: they are never fetched. */
  crossOriginFonts: string[]
  logos: LogoCandidate[]
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The index of the `}` that closes the block opened at `open`, or the end of the text. */
function closing(css: string, open: number) {
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return i
  }
  return css.length
}

/** The declarations directly inside a block, without the rules nested in it. */
function declarations(body: string): [string, string][] {
  let flat = ''
  let depth = 0
  for (const ch of body) {
    if (ch === '{') depth++
    else if (ch === '}') depth--
    else if (depth === 0) flat += ch
  }
  return flat
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d.includes(':'))
    .map((d) => {
      const colon = d.indexOf(':')
      return [d.slice(0, colon).trim(), d.slice(colon + 1).trim()]
    })
}

type RawRule = { selector: string; media: string | null; body: string }

/** Every style rule, with the `@media` condition around it; `@supports` and `@layer` are opened. */
function styleRules(css: string, media: string | null = null, out: RawRule[] = []): RawRule[] {
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open === -1) break
    const close = closing(css, open)
    const prelude = css.slice(i, open).split(/[;}]/).pop()!.trim()
    const body = css.slice(open + 1, close)
    if (/^@media/i.test(prelude)) {
      const condition = prelude.replace(/^@media\s*/i, '')
      styleRules(body, media ? `${media} and ${condition}` : condition, out)
    } else if (/^@(supports|layer|container|scope)/i.test(prelude)) {
      styleRules(body, media, out)
    } else if (!prelude.startsWith('@') && prelude) {
      out.push({ selector: prelude.replace(/\s+/g, ' '), media, body })
    }
    i = close + 1
  }
  return out
}

const NAMED: Record<string, string> = { white: '#FFFFFF', black: '#000000' }

const byte = (n: number) =>
  Math.round(Math.min(255, Math.max(0, n)))
    .toString(16)
    .padStart(2, '0')
const rgbHex = (r: number, g: number, b: number) => `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase()

/** Numbers of a colour function, `rgb(1 2 3 / 50%)` and `rgb(1, 2, 3, 0.5)` alike, alpha last. */
function channels(args: string): { values: string[]; alpha: number } {
  const [main, slashAlpha] = args.split('/')
  const values = main!
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter(Boolean)
  const rawAlpha = slashAlpha?.trim() ?? (values.length === 4 ? values.pop() : undefined)
  const alpha = rawAlpha
    ? rawAlpha.endsWith('%')
      ? parseFloat(rawAlpha) / 100
      : parseFloat(rawAlpha)
    : 1
  return { values, alpha }
}

const percentOr = (v: string, scale: number) =>
  v.endsWith('%') ? (parseFloat(v) / 100) * scale : parseFloat(v)

function hslHex(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return rgbHex(f(0) * 255, f(8) * 255, f(4) * 255)
}

/** OKLCH to sRGB, as CSS Color 4 defines it; out-of-gamut channels are clipped. */
function oklchHex(l: number, c: number, h: number) {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
  const [r, g, bl] = linear.map((x) => {
    const v = Math.min(1, Math.max(0, x))
    return (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255
  })
  return rgbHex(r!, g!, bl!)
}

/**
 * An opaque colour written in CSS as `#RRGGBB`, or null when the value is not one: a translucent
 * colour is not a palette colour. Reads hex, `rgb()`, `hsl()`, `oklch()`, white and black.
 */
export function toHex(value: string): string | null {
  const v = value.trim().toLowerCase()
  if (NAMED[v]) return NAMED[v]
  const hex = /^#([0-9a-f]{3,8})$/.exec(v)?.[1]
  if (hex) {
    if (hex.length === 3 || hex.length === 4) {
      if (hex.length === 4 && hex[3] !== 'f') return null
      return `#${[...hex.slice(0, 3)].map((d) => d + d).join('')}`.toUpperCase()
    }
    if (hex.length === 8 && !hex.endsWith('ff')) return null
    return hex.length === 6 || hex.length === 8 ? `#${hex.slice(0, 6)}`.toUpperCase() : null
  }
  const fn = /^(rgba?|hsla?|oklch)\(([^)]*)\)$/.exec(v)
  if (!fn) return null
  const { values, alpha } = channels(fn[2]!)
  if (values.length !== 3 || alpha < 1 || values.some((x) => Number.isNaN(parseFloat(x))))
    return null
  const [x, y, z] = values as [string, string, string]
  if (fn[1]!.startsWith('rgb')) {
    return rgbHex(percentOr(x, 255), percentOr(y, 255), percentOr(z, 255))
  }
  if (fn[1]!.startsWith('hsl')) {
    return hslHex(
      parseFloat(x),
      percentOr(y, 1) / (y.endsWith('%') ? 1 : 100),
      percentOr(z, 1) / (z.endsWith('%') ? 1 : 100),
    )
  }
  return oklchHex(percentOr(x, 1), percentOr(y, 0.4), parseFloat(z))
}

const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\([^)]*\)|\b(?:white|black)\b/gi

const isDark = (selector: string, media: string | null) =>
  /dark/i.test(selector) || /prefers-color-scheme\s*:\s*dark/i.test(media ?? '')

/** Follows `var(--x)` (with or without a fallback) through `lookup`, at most a few steps deep. */
function resolve(value: string, lookup: (name: string) => string | undefined): string {
  let current = value.trim()
  for (let step = 0; step < 6; step++) {
    const ref = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/.exec(current)
    if (!ref) return current
    current = (lookup(ref[1]!) ?? ref[2] ?? '').trim()
  }
  return current
}

/**
 * The custom properties of a stylesheet, grouped by selector and media condition. Colours are
 * resolved to `#RRGGBB`; a font stack is kept as written; any other value is left out.
 */
export function parseCssVariables(css: string): VariableGroup[] {
  const rules = styleRules(stripComments(css))
  const global = new Map<string, string>()
  for (const rule of rules) {
    for (const [name, value] of declarations(rule.body)) {
      if (name.startsWith('--') && !global.has(name)) global.set(name, value)
    }
  }
  const groups = new Map<string, VariableGroup>()
  for (const rule of rules) {
    const own = new Map(declarations(rule.body).filter(([name]) => name.startsWith('--')))
    if (own.size === 0) continue
    const key = `${rule.media ?? ''}|${rule.selector}`
    const group = groups.get(key) ?? {
      selector: rule.selector,
      scheme: isDark(rule.selector, rule.media) ? 'dark' : 'light',
      media: rule.media,
      variables: {},
    }
    for (const [name, raw] of own) {
      const value = resolve(raw, (n) => own.get(n) ?? global.get(n))
      const hex = toHex(value)
      if (hex) group.variables[name] = hex
      else if (/font/i.test(name) && value.length <= 160) group.variables[name] = value
    }
    if (Object.keys(group.variables).length > 0) groups.set(key, group)
  }
  return [...groups.values()]
}

/** Every opaque colour a stylesheet writes, as `#RRGGBB`. */
export function cssColors(css: string): string[] {
  return [
    ...new Set(
      [...stripComments(css).matchAll(COLOR_LITERAL)]
        .map(([literal]) => toHex(literal))
        .filter((hex): hex is string => hex !== null),
    ),
  ]
}

const unquote = (name: string) => name.trim().replace(/^['"]|['"]$/g, '')

const FORMATS: Record<string, FontFaceSource['format']> = {
  woff2: 'woff2',
  truetype: 'ttf',
  ttf: 'ttf',
  opentype: 'otf',
  otf: 'otf',
}
const PREFERENCE: FontFaceSource['format'][] = ['woff2', 'ttf', 'otf']

/**
 * The `@font-face` rules of a stylesheet, each with the one file to take (WOFF2 before TTF before
 * OTF), its address resolved against the stylesheet. A face with none of those formats is left out.
 */
export function parseFontFaces(css: string, sheetUrl: string): FontFaceSource[] {
  const faces: FontFaceSource[] = []
  for (const [, body] of stripComments(css).matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const decl = new Map(declarations(body!).map(([k, v]) => [k.toLowerCase(), v]))
    const family = unquote(decl.get('font-family') ?? '')
    const src = decl.get('src') ?? ''
    const files = [
      ...src.matchAll(
        /url\(\s*['"]?([^'")]+)['"]?\s*\)(?:\s*format\(\s*['"]?([\w-]+)['"]?\s*\))?/g,
      ),
    ]
      .filter(([, url]) => !url!.startsWith('data:'))
      .map(([, url, format]) => {
        const ext = /\.(woff2|ttf|otf)(?:[?#].*)?$/i.exec(url!)?.[1]?.toLowerCase()
        return { url: url!, format: FORMATS[format?.toLowerCase() ?? ''] ?? (ext && FORMATS[ext]) }
      })
      .filter((f): f is { url: string; format: FontFaceSource['format'] } => Boolean(f.format))
    const chosen = PREFERENCE.map((p) => files.find((f) => f.format === p)).find(Boolean)
    if (!family || !chosen) continue
    const rawWeight = (decl.get('font-weight') ?? '400').toLowerCase()
    faces.push({
      family,
      url: new URL(chosen.url, sheetUrl).href,
      format: chosen.format,
      weight: rawWeight === 'normal' ? '400' : rawWeight === 'bold' ? '700' : rawWeight,
      style: /italic|oblique/i.test(decl.get('font-style') ?? '') ? 'italic' : 'normal',
    })
  }
  return faces
}

/** At most this many logo candidates go to the model. */
const MAX_LOGOS = 8

/**
 * The files the home page may use as its logo: images and inline SVGs in its header whose src,
 * alt or class says "logo", its icons and its `og:image`.
 */
export function logoCandidates(html: string, siteUrl: string): LogoCandidate[] {
  const $ = load(html)
  const found: Omit<LogoCandidate, 'id'>[] = []
  const says = (...values: (string | undefined)[]) =>
    values.some((v) => v?.toLowerCase().includes('logo'))
  $('header img, header svg').each((_, el) => {
    const $el = $(el)
    if (el.tagName === 'svg') {
      if ($el.parents('svg').length > 0 || !says($el.attr('class'))) return
      let svg = $.html(el)
      if (!/^<svg[^>]*\sxmlns=/.test(svg)) {
        svg = svg.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"')
      }
      found.push({ source: 'header', svg, hint: `inline svg, class "${$el.attr('class')}"` })
      return
    }
    const src = $el.attr('src')
    if (!src || src.startsWith('data:') || !says(src, $el.attr('alt'), $el.attr('class'))) return
    found.push({
      source: 'header',
      url: new URL(src, siteUrl).href,
      hint: `header image, alt "${$el.attr('alt') ?? ''}"`,
    })
  })
  $('link[rel~="icon"]').each((_, el) => {
    const href = $(el).attr('href')
    if (!href || href.startsWith('data:')) return
    found.push({
      source: 'icon',
      url: new URL(href, siteUrl).href,
      hint: `icon, type "${$(el).attr('type') ?? ''}", sizes "${$(el).attr('sizes') ?? ''}"`,
    })
  })
  const og = $('meta[property="og:image"]').attr('content')
  if (og && !og.startsWith('data:')) {
    found.push({ source: 'og-image', url: new URL(og, siteUrl).href, hint: 'og:image' })
  }
  const seen = new Set<string>()
  return found
    .filter((c) => {
      const key = c.url ?? c.svg!
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, MAX_LOGOS)
    .map((c, i) => ({ id: `logo-${i + 1}`, ...c }))
}

/**
 * Reads the brand a site already has: its custom properties grouped by selector and colour scheme,
 * every colour it writes, its own `@font-face` files and its logo candidates. Fonts on other hosts
 * are listed by address and never fetched.
 */
export async function collectBrandSources(
  siteUrl: string,
  fetch: FetchPage,
): Promise<BrandSources> {
  const origin = new URL(siteUrl).origin
  const { home, sheets } = await readSiteStyles(siteUrl, fetch)
  const groups = sheets.flatMap((sheet) => parseCssVariables(sheet.css))
  const colors = new Set(sheets.flatMap((sheet) => cssColors(sheet.css)))
  for (const group of groups) {
    for (const value of Object.values(group.variables))
      if (/^#[0-9A-F]{6}$/.test(value)) colors.add(value)
  }
  const faces = sheets.flatMap((sheet) => parseFontFaces(sheet.css, sheet.url))
  return {
    siteUrl,
    groups,
    colors: [...colors],
    hasDarkPalette: groups.some(
      (g) => g.scheme === 'dark' && Object.values(g.variables).some((v) => v.startsWith('#')),
    ),
    fontFaces: faces.filter((f) => new URL(f.url).origin === origin),
    crossOriginFonts: faces.filter((f) => new URL(f.url).origin !== origin).map((f) => f.url),
    logos: logoCandidates(home, siteUrl),
  }
}
