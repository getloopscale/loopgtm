import sharp from 'sharp'

import type { Figure } from '../writer/figures'

/** As wide as the site's cover, so a figure fills the article column at any size. */
export const FIGURE_WIDTH = 1200

const FONT_SIZE = 20
const LINE_HEIGHT = 30
const PADDING = 36
const BAR = 44
/** Characters of a monospace line at FONT_SIZE that fit the panel; a longer line wraps. */
const LINE_CHARS = 90
/** Fonts installed with the system; nothing is fetched while drawing. */
const FONT = "'DejaVu Sans Mono', 'Liberation Mono', Menlo, Consolas, monospace"

const LABEL: Record<Figure['kind'], string> = { tree: 'Files', terminal: 'Terminal', code: 'Code' }

/** The text as the panel shows it: tabs as spaces, long lines wrapped, no trailing blank line. */
function panelLines(text: string): string[] {
  return text
    .replace(/\t/g, '  ')
    .replace(/\s+$/, '')
    .split('\n')
    .flatMap((line) => {
      if (line.length <= LINE_CHARS) return [line]
      const parts: string[] = []
      for (let i = 0; i < line.length; i += LINE_CHARS) parts.push(line.slice(i, i + LINE_CHARS))
      return parts
    })
}

/** The height of the image a figure's text needs. */
export function figureHeight(text: string): number {
  return BAR + PADDING * 2 + panelLines(text).length * LINE_HEIGHT
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Draws a figure as a dark terminal or editor panel, monospace text on one colour for every theme
 * of the site, and returns it as WebP.
 */
export async function renderFigure(figure: Pick<Figure, 'kind' | 'text'>): Promise<Uint8Array> {
  const lines = panelLines(figure.text)
  const height = figureHeight(figure.text)
  const text = lines
    .map(
      (line, i) =>
        `<text x="${PADDING}" y="${BAR + PADDING + (i + 1) * LINE_HEIGHT - 8}" xml:space="preserve">${escapeXml(line)}</text>`,
    )
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${FIGURE_WIDTH}" height="${height}">
<rect width="100%" height="100%" rx="14" fill="#16191d"/>
<rect width="100%" height="${BAR}" rx="14" fill="#23272d"/>
<rect y="${BAR - 14}" width="100%" height="14" fill="#23272d"/>
<circle cx="26" cy="${BAR / 2}" r="7" fill="#ff5f57"/><circle cx="50" cy="${BAR / 2}" r="7" fill="#febc2e"/><circle cx="74" cy="${BAR / 2}" r="7" fill="#28c840"/>
<text x="${FIGURE_WIDTH / 2}" y="${BAR / 2 + 6}" text-anchor="middle" font-family="${FONT}" font-size="16" fill="#9aa3ad">${LABEL[figure.kind]}</text>
<g font-family="${FONT}" font-size="${FONT_SIZE}" fill="#e6e9ec">${text}</g>
</svg>`
  return new Uint8Array(await sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer())
}
