import sharp from 'sharp'

import { BLOG_COVER } from './cover'

/** The symbol's side on the cover, in pixels: drawn at 400 units, shown at 420, centred. */
const SYMBOL_SIZE = 420
/**
 * Below this distance between two colours (Euclidean, in RGB from 0 to 255), the accent would
 * vanish on the background, so the symbol draws its accent in paper instead.
 */
const MIN_ACCENT_DISTANCE = 90

export type SymbolCoverInput = {
  /** The symbol's SVG document, as the site keeps it: a 400 by 400 viewBox. */
  symbolSvg: string
  background: string
  accent: string
  paper: string
}

function rgb(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!match) throw new Error(`"${hex}" is not a colour written as # and six hex digits`)
  return [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)]
}

function distance(a: string, b: string) {
  const [r1, g1, b1] = rgb(a)
  const [r2, g2, b2] = rgb(b)
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2)
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What sits between the symbol's own `<svg ...>` and `</svg>`. */
function innerSvg(svg: string): string {
  const match = /<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/i.exec(svg)
  if (!match) throw new Error('The symbol is not an <svg> document')
  return match[1]!
}

/**
 * The cover as SVG: one flat background and the symbol centred at 420 pixels, with empty space
 * around it. On a background close to the accent, the accent fills become paper.
 */
export function symbolCoverSvg({ symbolSvg, background, accent, paper }: SymbolCoverInput): string {
  let symbol = innerSvg(symbolSvg)
  if (distance(background, accent) < MIN_ACCENT_DISTANCE) {
    symbol = symbol.replace(
      new RegExp(`fill=(["'])${escapeRegExp(accent)}\\1`, 'gi'),
      `fill="${paper}"`,
    )
  }
  const { width, height } = BLOG_COVER
  const x = (width - SYMBOL_SIZE) / 2
  const y = (height - SYMBOL_SIZE) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" fill="${background}"/>
<svg x="${x}" y="${y}" width="${SYMBOL_SIZE}" height="${SYMBOL_SIZE}" viewBox="0 0 400 400">${symbol}</svg>
</svg>`
}

/** A cover's SVG as the 1200x630 WebP an article carries. */
export async function coverWebp(svg: string): Promise<Uint8Array> {
  return new Uint8Array(await sharp(Buffer.from(svg)).webp({ quality: 85 }).toBuffer())
}

/** Draws a cover from one symbol of the site's kit, as a 1200x630 WebP. */
export async function renderSymbolCover(input: SymbolCoverInput): Promise<Uint8Array> {
  return coverWebp(symbolCoverSvg(input))
}
