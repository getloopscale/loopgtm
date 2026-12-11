/**
 * Carousel slides for LinkedIn, drawn from text by code. The words on a slide are the words the
 * agent wrote, set in a font, so an image can never carry a misspelling the way a generated one
 * can. The idea of keeping the visible text apart from everything else comes from ima2-gen's card
 * news planner (github.com/lidge-ai/ima2-gen, MIT); no code was taken from it.
 */
import sharp from 'sharp'

import { drawText, escapeXml, type BrandStyle } from './brand-style'

export type Slide = { heading: string; body: string }

/** Square, which LinkedIn shows whole in the feed on a phone and on a desktop. */
export const SLIDE_SIZE = 1080
const PADDING = 96

/**
 * Each block of text: its size, its leading, the characters of DejaVu Sans that fit one line of the
 * 888 pixel column (about 0.6 em a character, rounded down so a wide line still fits), and the
 * lines the slide leaves it.
 */
const BLOCKS = {
  heading: { size: 64, leading: 76, chars: 23, lines: 3 },
  body: { size: 40, leading: 56, chars: 40, lines: 9 },
} as const

/** Wraps at spaces, keeps the writer's line breaks, and splits only a word longer than a line. */
export function slideLines(text: string, chars: number): string[] {
  return text
    .trim()
    .split('\n')
    .flatMap((paragraph) => {
      const lines: string[] = []
      let line = ''
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        for (let piece = word; piece; piece = piece.slice(chars)) {
          const part = piece.slice(0, chars)
          if (!line) line = part
          else if (line.length + 1 + part.length <= chars) line += ` ${part}`
          else {
            lines.push(line)
            line = part
          }
        }
      }
      lines.push(line)
      return lines
    })
}

const preview = (text: string) => {
  const words = text.trim().split(/\s+/)
  return words.length > 6 ? `${words.slice(0, 6).join(' ')}…` : words.join(' ')
}

/** What does not fit the slide, one sentence per block; empty when the slide can be drawn. */
export function slideIssues(slide: Slide): string[] {
  return (['heading', 'body'] as const).flatMap((block) => {
    const { chars, lines } = BLOCKS[block]
    const taken = slideLines(slide[block], chars).length
    return taken > lines
      ? [`The ${block} "${preview(slide[block])}" takes ${taken} lines; a slide fits ${lines}`]
      : []
  })
}

/** Slide `index` of `total` as SVG, in the project's style: its dark palette and its font. */
export function slideSvg(slide: Slide, index: number, total: number, style: BrandStyle): string {
  const issues = slideIssues(slide)
  if (issues.length) throw new Error(`Slide ${index} cannot be drawn: ${issues.join('; ')}`)
  const { slide: colors, slideFace: face } = style
  const heading = slideLines(slide.heading, BLOCKS.heading.chars)
  const body = slideLines(slide.body, BLOCKS.body.chars)
  const text = (lines: string[], top: number, block: 'heading' | 'body') =>
    lines
      .map((line, i) =>
        drawText(face, {
          x: PADDING,
          y: top + (i + 1) * BLOCKS[block].leading,
          text: line,
          size: BLOCKS[block].size,
          ...(block === 'heading' ? { weight: 700 } : {}),
          fill: colors[block],
          preserve: true,
        }),
      )
      .join('')
  const headingTop = 150
  const bodyTop = headingTop + heading.length * BLOCKS.heading.leading + 40
  const counter = drawText(face, {
    x: SLIDE_SIZE - PADDING,
    y: SLIDE_SIZE - PADDING + 20,
    text: `${index} / ${total}`,
    size: 28,
    anchor: 'end',
    fill: colors.muted,
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SLIDE_SIZE}" height="${SLIDE_SIZE}" font-family="${escapeXml(face.family)}">
<rect width="100%" height="100%" fill="${colors.background}"/>
<rect x="${PADDING}" y="${PADDING}" width="72" height="8" rx="4" fill="${colors.accent}"/>
${text(heading, headingTop, 'heading')}
${text(body, bodyTop, 'body')}
${counter}
</svg>`
}

/** Draws slide `index` of `total` as WebP. Text that does not fit is refused, never cut. */
export async function renderSlide(
  slide: Slide,
  index: number,
  total: number,
  style: BrandStyle,
): Promise<Uint8Array> {
  const svg = slideSvg(slide, index, total, style)
  return new Uint8Array(await sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer())
}
