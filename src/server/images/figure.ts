import sharp from 'sharp'

import type { BarsFigure, FlowFigure, PanelFigure, RowsFigure } from '../writer/figures'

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

const LABEL: Record<PanelFigure['kind'], string> = {
  tree: 'Files',
  terminal: 'Terminal',
  code: 'Code',
}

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

/** What drawing a figure needs: a panel's kind and text, or a diagram's own fields. */
export type FigureDrawing =
  | Pick<PanelFigure, 'kind' | 'text'>
  | Pick<FlowFigure, 'kind' | 'title' | 'steps'>
  | Pick<RowsFigure, 'kind' | 'title' | 'rows'>
  | Pick<BarsFigure, 'kind' | 'title' | 'bars' | 'note'>

/**
 * Draws a figure and returns it as WebP: a panel as a dark terminal or editor, a flow, rows or bars
 * figure as a diagram on paper.
 */
export async function renderFigure(figure: FigureDrawing): Promise<Uint8Array> {
  switch (figure.kind) {
    case 'flow':
      return toWebp(flowSvg(figure))
    case 'rows':
      return toWebp(rowsSvg(figure))
    case 'bars':
      return toWebp(barsSvg(figure))
    default:
      return toWebp(panelSvg(figure))
  }
}

const toWebp = async (svg: string) =>
  new Uint8Array(await sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer())

/** A dark terminal or editor panel, monospace text on one colour for every theme of the site. */
function panelSvg(figure: Pick<PanelFigure, 'kind' | 'text'>): string {
  const lines = panelLines(figure.text)
  const height = figureHeight(figure.text)
  const text = lines
    .map(
      (line, i) =>
        `<text x="${PADDING}" y="${BAR + PADDING + (i + 1) * LINE_HEIGHT - 8}" xml:space="preserve">${escapeXml(line)}</text>`,
    )
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${FIGURE_WIDTH}" height="${height}">
<rect width="100%" height="100%" rx="14" fill="#16191d"/>
<rect width="100%" height="${BAR}" rx="14" fill="#23272d"/>
<rect y="${BAR - 14}" width="100%" height="14" fill="#23272d"/>
<circle cx="26" cy="${BAR / 2}" r="7" fill="#ff5f57"/><circle cx="50" cy="${BAR / 2}" r="7" fill="#febc2e"/><circle cx="74" cy="${BAR / 2}" r="7" fill="#28c840"/>
<text x="${FIGURE_WIDTH / 2}" y="${BAR / 2 + 6}" text-anchor="middle" font-family="${FONT}" font-size="16" fill="#9aa3ad">${LABEL[figure.kind]}</text>
<g font-family="${FONT}" font-size="${FONT_SIZE}" fill="#e6e9ec">${text}</g>
</svg>`
}

// Diagrams: paper, ink boxes, one lime highlight, the brand type.
const PAPER_BG = '#F4F3EF'
const INK = '#16191A'
const MUTED = '#5A615F'
const LINE = '#DCDAD3'
const PAPER = '#FBFAF7'
const LIME = '#C4E34F'
/** The brand face, installed in the image from `ops/fonts`; DejaVu Sans when it is missing. */
const DIAGRAM_FONT = "'Hanken Grotesk', 'DejaVu Sans', sans-serif"
const PAD = 56

function frame(height: number, body: string, title: string | undefined): string {
  const heading = title
    ? `<text x="${PAD}" y="${PAD + 6}" font-size="22" font-weight="700" fill="${INK}">${escapeXml(title)}</text>`
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${FIGURE_WIDTH}" height="${height}" font-family="${escapeXml(DIAGRAM_FONT)}">
<rect width="${FIGURE_WIDTH}" height="${height}" rx="16" fill="${PAPER_BG}"/>
${heading}
${body}</svg>`
}

function box(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  highlight: boolean | undefined,
  size = 21,
): string {
  const fill = highlight ? LIME : INK
  const color = highlight ? INK : PAPER
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}"/>
<text x="${x + w / 2}" y="${y + h / 2 + size * 0.36}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${color}">${escapeXml(label)}</text>`
}

function arrow(x1: number, y: number, x2: number): string {
  return `<line x1="${x1}" y1="${y}" x2="${x2 - 4}" y2="${y}" stroke="${INK}" stroke-width="2.5"/>
<path d="M${x2 - 12} ${y - 7} L${x2} ${y} L${x2 - 12} ${y + 7}" fill="none" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>`
}

/** Steps in a row, each tied to the next by an arrow, with a short note under each. */
export function flowSvg({ title, steps }: Pick<FlowFigure, 'title' | 'steps'>): string {
  const gap = 46
  const w = (FIGURE_WIDTH - PAD * 2 - gap * (steps.length - 1)) / steps.length
  const y = title ? PAD + 50 : PAD
  const h = 76
  const body = steps
    .map((s, i) => {
      const x = PAD + i * (w + gap)
      const note = s.note
        ? `<text x="${x + w / 2}" y="${y + h + 34}" text-anchor="middle" font-size="17" fill="${MUTED}">${escapeXml(s.note)}</text>`
        : ''
      const link = i < steps.length - 1 ? arrow(x + w + 8, y + h / 2, x + w + gap - 8) : ''
      return box(x, y, w, h, s.label, s.highlight) + note + link
    })
    .join('')
  return frame(y + h + 34 + PAD, body, title)
}

/** Two or three rows of steps on one time line: the width of a step is its share of the row. */
export function rowsSvg({ title, rows }: Pick<RowsFigure, 'title' | 'rows'>): string {
  const labelH = 34
  const h = 64
  const rowGap = 40
  let y = title ? PAD + 46 : PAD
  const body = rows
    .map((row) => {
      const total = row.steps.reduce((sum, s) => sum + (s.size ?? 1), 0)
      const space = FIGURE_WIDTH - PAD * 2 - 10 * (row.steps.length - 1)
      let x = PAD
      const top = y
      const boxes = row.steps
        .map((s) => {
          const w = (space * (s.size ?? 1)) / total
          const part = s.empty
            ? `<rect x="${x}" y="${top + labelH}" width="${w}" height="${h}" rx="10" fill="none" stroke="${MUTED}" stroke-width="2" stroke-dasharray="7 6"/>
<text x="${x + w / 2}" y="${top + labelH + h / 2 + 7}" text-anchor="middle" font-size="19" fill="${MUTED}">${escapeXml(s.label)}</text>`
            : box(x, top + labelH, w, h, s.label, s.highlight, 19)
          x += w + 10
          return part
        })
        .join('')
      y += labelH + h + rowGap
      return `<text x="${PAD}" y="${top + 22}" font-size="19" font-weight="700" fill="${INK}">${escapeXml(row.label)}</text>${boxes}`
    })
    .join('')
  return frame(y - rowGap + PAD, body, title)
}

/** Horizontal bars with their values as the source writes them; the one the article is about is lime. */
export function barsSvg({
  title,
  bars,
  note,
}: Pick<BarsFigure, 'title' | 'bars' | 'note'>): string {
  // Every value may be 0; the bars then keep their minimum width instead of dividing by zero.
  const max = Math.max(...bars.map((b) => b.value)) || 1
  const labelW = 300
  const barH = 44
  const gap = 22
  const top = PAD + 50
  const span = FIGURE_WIDTH - PAD * 2 - labelW - 110
  const body = bars
    .map((b, i) => {
      const y = top + i * (barH + gap)
      const w = Math.max(6, (span * b.value) / max)
      return `<text x="${PAD}" y="${y + barH / 2 + 7}" font-size="20" fill="${INK}">${escapeXml(b.label)}</text>
<rect x="${PAD + labelW}" y="${y}" width="${w}" height="${barH}" rx="8" fill="${b.highlight ? LIME : INK}"/>
<text x="${PAD + labelW + w + 14}" y="${y + barH / 2 + 7}" font-size="20" font-weight="700" fill="${INK}">${escapeXml(b.display)}</text>`
    })
    .join('')
  const end = top + bars.length * (barH + gap)
  const foot = note
    ? `<line x1="${PAD}" y1="${end + 6}" x2="${FIGURE_WIDTH - PAD}" y2="${end + 6}" stroke="${LINE}" stroke-width="2"/><text x="${PAD}" y="${end + 40}" font-size="17" fill="${MUTED}">${escapeXml(note)}</text>`
    : ''
  return frame(end + (note ? 50 : 0) + PAD - gap, body + foot, title)
}
