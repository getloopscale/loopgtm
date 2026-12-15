/**
 * How the drawn images of a project look: the diagrams of an article and the slides of a social
 * carousel. A project without a brand kit gets the values these images had before kits, so its
 * images do not change.
 *
 * librsvg, which sharp draws SVG with, finds fonts only through fontconfig, so a project's font,
 * kept as WOFF2 bytes in `brand_assets`, is invisible to it (and the freetype inside sharp does not
 * read WOFF2 at all). A kit font is therefore drawn here: fontkit lays the text out, kerning
 * included, and each glyph becomes an SVG path.
 */
import { create, type Font } from 'fontkit'

import type { BrandKit } from '../../shared/brand'

/** The colours of a diagram: paper, ink boxes and one highlight. */
export type DiagramPalette = {
  background: string
  ink: string
  muted: string
  line: string
  paper: string
  highlight: string
}

/** The colours of a carousel slide. */
export type SlidePalette = {
  background: string
  heading: string
  body: string
  muted: string
  accent: string
}

/** One font file of the kit, read by fontkit, with the weights it covers. */
type OutlineFile = { font: Font; minWeight: number; maxWeight: number }

/**
 * How text is set. `system` writes `<text>` with a CSS font list that fontconfig resolves; `outline`
 * draws the kit's own font as paths, and keeps `family` for any text the font has no glyph for.
 */
export type Typeface =
  { kind: 'system'; family: string } | { kind: 'outline'; family: string; files: OutlineFile[] }

export type BrandStyle = {
  diagram: DiagramPalette
  slide: SlidePalette
  diagramFace: Typeface
  slideFace: Typeface
}

/** The fallback after a kit's font: DejaVu Sans is installed in the image, nothing is fetched. */
const SYSTEM_FALLBACK = "'DejaVu Sans', sans-serif"

/** What every image looked like before kits; a project with no kit keeps it. */
export const DEFAULT_STYLE: BrandStyle = {
  diagram: {
    background: '#F4F3EF',
    ink: '#16191A',
    muted: '#5A615F',
    line: '#DCDAD3',
    paper: '#FBFAF7',
    highlight: '#C4E34F',
  },
  slide: {
    background: '#101216',
    heading: '#f4f6f8',
    body: '#c4cbd3',
    muted: '#8a939d',
    accent: '#7c8cff',
  },
  // Hanken Grotesk is installed in the image from `ops/fonts`.
  diagramFace: { kind: 'system', family: `'Hanken Grotesk', ${SYSTEM_FALLBACK}` },
  slideFace: { kind: 'system', family: "'DejaVu Sans', 'Liberation Sans', Arial, sans-serif" },
}

/** Raised when a kit's font file cannot be read as a font. */
export class BrandFontError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrandFontError'
  }
}

function weightRange(weight: string): [number, number] {
  const [min, max = min] = weight.split(' ').map(Number)
  return [min!, max!]
}

/**
 * The typeface of a kit. A font whose licence is `unknown` is never drawn: the text uses the kit's
 * fallback list. A font with files is drawn from them. A font with no files is named, so a font
 * installed on the server (Hanken Grotesk is) still applies.
 */
export function kitTypeface(kit: BrandKit, fontBytes: ReadonlyMap<string, Uint8Array>): Typeface {
  const sans = kit.fonts.sans
  if (sans.licence === 'unknown') return { kind: 'system', family: sans.fallback }
  const family = `'${sans.family}', ${SYSTEM_FALLBACK}`
  const files = sans.files
    .filter((f) => f.style === 'normal')
    .map((f) => {
      const bytes = fontBytes.get(f.assetId)
      if (!bytes) {
        throw new BrandFontError(
          `The bytes of font file ${f.assetId} (${sans.family}) were not loaded`,
        )
      }
      let font
      try {
        font = create(Buffer.from(bytes))
      } catch (error) {
        throw new BrandFontError(
          `Font file ${f.assetId} (${sans.family}, ${f.format}) cannot be read: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (!('layout' in font)) {
        throw new BrandFontError(
          `Font file ${f.assetId} (${sans.family}) is a collection, not one font`,
        )
      }
      const [minWeight, maxWeight] = weightRange(f.weight)
      return { font, minWeight, maxWeight }
    })
  return files.length ? { kind: 'outline', family, files } : { kind: 'system', family }
}

/** The style of a project with this kit: the light palette for diagrams, the dark one for slides. */
export function kitStyle(kit: BrandKit, fontBytes: ReadonlyMap<string, Uint8Array>): BrandStyle {
  const { light, dark } = kit.colors
  const face = kitTypeface(kit, fontBytes)
  return {
    diagram: {
      background: light.background,
      ink: light.text,
      muted: light.textMuted,
      line: light.line,
      paper: light.surface,
      highlight: light.accentFill,
    },
    slide: {
      background: dark.background,
      heading: dark.text,
      body: dark.text,
      muted: dark.textMuted,
      accent: dark.accentFill,
    },
    diagramFace: face,
    slideFace: face,
  }
}

export const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export type TextRun = {
  x: number
  y: number
  text: string
  size: number
  weight?: number
  anchor?: 'middle' | 'end'
  fill: string
  /** Keep runs of spaces, as a terminal line or a slide line needs. */
  preserve?: boolean
}

const variations = new WeakMap<Font, Map<number, Font>>()

/** The font of the face for a weight: the file that covers it, or the nearest, set to it if variable. */
function fontFor(files: OutlineFile[], weight: number): Font {
  const distance = (f: OutlineFile) =>
    weight < f.minWeight ? f.minWeight - weight : weight > f.maxWeight ? weight - f.maxWeight : 0
  const file = files.reduce((best, f) => (distance(f) < distance(best) ? f : best))
  if (!file.font.variationAxes.wght) return file.font
  const wght = Math.min(Math.max(weight, file.minWeight), file.maxWeight)
  let cache = variations.get(file.font)
  if (!cache) variations.set(file.font, (cache = new Map()))
  let instance = cache.get(wght)
  if (!instance) cache.set(wght, (instance = file.font.getVariation({ wght })))
  return instance
}

const round = (n: number) => Math.round(n * 100) / 100

/**
 * The width of one character over the font size, for a system face that cannot be measured here.
 * Hanken Grotesk at weight 600 sets a label at about 0.49; the margin covers wider fallbacks.
 */
const SYSTEM_CHAR_WIDTH = 0.55

/** How wide a run of text is drawn: measured in a kit's own font, estimated in a system one. */
export function textWidth(
  face: Typeface,
  { text, size, weight }: Pick<TextRun, 'text' | 'size' | 'weight'>,
): number {
  if (face.kind === 'outline') {
    const font = fontFor(face.files, weight ?? 400)
    const laid = font.layout(text)
    if (laid.glyphs.every((g) => g.id !== 0)) return (laid.advanceWidth * size) / font.unitsPerEm
  }
  return text.length * size * SYSTEM_CHAR_WIDTH
}

/** The text broken between words into lines no wider than `width`; a longer word keeps its own line. */
export function wrapText(
  face: Typeface,
  { text, size, weight }: Pick<TextRun, 'text' | 'size' | 'weight'>,
  width: number,
): string[] {
  const lines: string[] = []
  for (const word of text.trim().split(/\s+/)) {
    const last = lines.at(-1)
    const joined = last === undefined ? word : `${last} ${word}`
    if (last !== undefined && textWidth(face, { text: joined, size, weight }) <= width) {
      lines[lines.length - 1] = joined
    } else {
      lines.push(word)
    }
  }
  return lines
}

/** The run as SVG paths, or null when the font lacks a glyph for one of its characters. */
function outlineText(files: OutlineFile[], run: TextRun): string | null {
  const font = fontFor(files, run.weight ?? 400)
  const text = run.preserve ? run.text : run.text.replace(/\s+/g, ' ').trim()
  const laid = font.layout(text)
  if (laid.glyphs.some((g) => g.id === 0)) return null
  const scale = run.size / font.unitsPerEm
  const width = laid.advanceWidth * scale
  const left =
    run.anchor === 'middle' ? run.x - width / 2 : run.anchor === 'end' ? run.x - width : run.x
  let pen = 0
  const d = laid.glyphs
    .map((glyph, i) => {
      const at = laid.positions[i]!
      const path = glyph.path
        .scale(scale, -scale)
        .translate(round(left + pen + at.xOffset * scale), round(run.y - at.yOffset * scale))
        .toSVG()
      pen += at.xAdvance * scale
      return path
    })
    .join('')
  return `<path d="${d}" fill="${run.fill}"/>`
}

/**
 * One run of text as SVG. A system face writes `<text>`, which takes its font from the nearest
 * `font-family` around it; an outline face draws paths, or `<text>` in its family when the font has
 * no glyph for a character, so no character is ever drawn as an empty box.
 */
export function drawText(face: Typeface, run: TextRun): string {
  if (face.kind === 'outline') {
    const paths = outlineText(face.files, run)
    if (paths !== null) return paths
  }
  const anchor = run.anchor ? ` text-anchor="${run.anchor}"` : ''
  const weight = run.weight ? ` font-weight="${run.weight}"` : ''
  const family = face.kind === 'outline' ? ` font-family="${escapeXml(face.family)}"` : ''
  const space = run.preserve ? ' xml:space="preserve"' : ''
  return `<text x="${run.x}" y="${run.y}"${anchor} font-size="${run.size}"${weight}${family} fill="${run.fill}"${space}>${escapeXml(run.text)}</text>`
}
