import sharp from 'sharp'

import type { BarsFigure, FlowFigure, PanelFigure, RowsFigure } from '../writer/figures'
import { drawText, escapeXml, textWidth, wrapText, type BrandStyle } from './brand-style'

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

/** What drawing a figure needs: a panel's kind and text, or a diagram's own fields. */
export type FigureDrawing =
  | Pick<PanelFigure, 'kind' | 'text'>
  | Pick<FlowFigure, 'kind' | 'title' | 'steps'>
  | Pick<RowsFigure, 'kind' | 'title' | 'rows'>
  | Pick<BarsFigure, 'kind' | 'title' | 'bars' | 'note'>

/**
 * Draws a figure and returns it as WebP: a panel as a dark terminal or editor, the same for every
 * project, and a flow, rows or bars figure as a diagram in the project's style.
 */
export async function renderFigure(figure: FigureDrawing, style: BrandStyle): Promise<Uint8Array> {
  switch (figure.kind) {
    case 'flow':
      return toWebp(flowSvg(figure, style))
    case 'rows':
      return toWebp(rowsSvg(figure, style))
    case 'bars':
      return toWebp(barsSvg(figure, style))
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

// Diagrams: paper, ink boxes, one highlight and the brand type, all from the project's style.
const PAD = 56

function frame(style: BrandStyle, height: number, body: string, title: string | undefined): string {
  const { diagram, diagramFace } = style
  const heading = title
    ? drawText(diagramFace, {
        x: PAD,
        y: PAD + 6,
        text: title,
        size: 22,
        weight: 700,
        fill: diagram.ink,
      })
    : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${FIGURE_WIDTH}" height="${height}" font-family="${escapeXml(diagramFace.family)}">
<rect width="${FIGURE_WIDTH}" height="${height}" rx="16" fill="${diagram.background}"/>
${heading}
${body}</svg>`
}

/** Space kept between a label and each side of its box. */
const LABEL_MARGIN = 10
/** Lines of a label that fit the height of a box. */
const LABEL_LINES = 2
const MIN_LABEL_SIZE = 8

/** A label centred in its box: on two lines when one is too wide, then smaller until it fits. */
function boxLabel(
  style: BrandStyle,
  at: { x: number; y: number; w: number; h: number },
  run: { text: string; size: number; weight?: number; fill: string; baseline: number },
): string {
  const face = style.diagramFace
  const room = at.w - LABEL_MARGIN * 2
  let size = run.size
  let lines = wrapText(face, { ...run, size }, room)
  const fits = () =>
    lines.length <= LABEL_LINES &&
    lines.every((text) => textWidth(face, { text, size, weight: run.weight }) <= room)
  while (!fits() && size > MIN_LABEL_SIZE) {
    size -= 1
    lines = wrapText(face, { ...run, size }, room)
  }
  const leading = size * 1.2
  const first = at.y + at.h / 2 + run.baseline - ((lines.length - 1) * leading) / 2
  return lines
    .map((text, i) =>
      drawText(face, {
        x: at.x + at.w / 2,
        y: first + i * leading,
        text,
        size,
        weight: run.weight,
        anchor: 'middle',
        fill: run.fill,
      }),
    )
    .join('')
}

function box(
  style: BrandStyle,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  highlight: boolean | undefined,
  size = 21,
): string {
  const { diagram } = style
  const fill = highlight ? diagram.highlight : diagram.ink
  const color = highlight ? diagram.ink : diagram.paper
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}"/>
${boxLabel(style, { x, y, w, h }, { text: label, size, weight: 600, fill: color, baseline: size * 0.36 })}`
}

function arrow(ink: string, x1: number, y: number, x2: number): string {
  return `<line x1="${x1}" y1="${y}" x2="${x2 - 4}" y2="${y}" stroke="${ink}" stroke-width="2.5"/>
<path d="M${x2 - 12} ${y - 7} L${x2} ${y} L${x2 - 12} ${y + 7}" fill="none" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>`
}

/** Steps in a row, each tied to the next by an arrow, with a short note under each. */
export function flowSvg(
  { title, steps }: Pick<FlowFigure, 'title' | 'steps'>,
  style: BrandStyle,
): string {
  const { diagram, diagramFace } = style
  const gap = 46
  const w = (FIGURE_WIDTH - PAD * 2 - gap * (steps.length - 1)) / steps.length
  const y = title ? PAD + 50 : PAD
  const h = 76
  const noteLeading = 22
  const notes = steps.map((s) =>
    s.note ? wrapText(diagramFace, { text: s.note, size: 17 }, w + gap - 14) : [],
  )
  const extraLines = Math.max(0, ...notes.map((lines) => lines.length - 1))
  const body = steps
    .map((s, i) => {
      const x = PAD + i * (w + gap)
      const note = notes[i]!.map((text, line) =>
        drawText(diagramFace, {
          x: x + w / 2,
          y: y + h + 34 + line * noteLeading,
          text,
          size: 17,
          anchor: 'middle',
          fill: diagram.muted,
        }),
      ).join('')
      const link =
        i < steps.length - 1 ? arrow(diagram.ink, x + w + 8, y + h / 2, x + w + gap - 8) : ''
      return box(style, x, y, w, h, s.label, s.highlight) + note + link
    })
    .join('')
  return frame(style, y + h + 34 + extraLines * noteLeading + PAD, body, title)
}

/** Two or three rows of steps on one time line: the width of a step is its share of the row. */
export function rowsSvg(
  { title, rows }: Pick<RowsFigure, 'title' | 'rows'>,
  style: BrandStyle,
): string {
  const { diagram, diagramFace } = style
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
            ? `<rect x="${x}" y="${top + labelH}" width="${w}" height="${h}" rx="10" fill="none" stroke="${diagram.muted}" stroke-width="2" stroke-dasharray="7 6"/>
${boxLabel(style, { x, y: top + labelH, w, h }, { text: s.label, size: 19, fill: diagram.muted, baseline: 7 })}`
            : box(style, x, top + labelH, w, h, s.label, s.highlight, 19)
          x += w + 10
          return part
        })
        .join('')
      y += labelH + h + rowGap
      return (
        drawText(diagramFace, {
          x: PAD,
          y: top + 22,
          text: row.label,
          size: 19,
          weight: 700,
          fill: diagram.ink,
        }) + boxes
      )
    })
    .join('')
  return frame(style, y - rowGap + PAD, body, title)
}

/** Horizontal bars with their values as the source writes them; the one the article is about is highlighted. */
export function barsSvg(
  { title, bars, note }: Pick<BarsFigure, 'title' | 'bars' | 'note'>,
  style: BrandStyle,
): string {
  const { diagram, diagramFace } = style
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
      return `${drawText(diagramFace, { x: PAD, y: y + barH / 2 + 7, text: b.label, size: 20, fill: diagram.ink })}
<rect x="${PAD + labelW}" y="${y}" width="${w}" height="${barH}" rx="8" fill="${b.highlight ? diagram.highlight : diagram.ink}"/>
${drawText(diagramFace, { x: PAD + labelW + w + 14, y: y + barH / 2 + 7, text: b.display, size: 20, weight: 700, fill: diagram.ink })}`
    })
    .join('')
  const end = top + bars.length * (barH + gap)
  const foot = note
    ? `<line x1="${PAD}" y1="${end + 6}" x2="${FIGURE_WIDTH - PAD}" y2="${end + 6}" stroke="${diagram.line}" stroke-width="2"/>${drawText(diagramFace, { x: PAD, y: end + 40, text: note, size: 17, fill: diagram.muted })}`
    : ''
  return frame(style, end + (note ? 50 : 0) + PAD - gap, body + foot, title)
}
