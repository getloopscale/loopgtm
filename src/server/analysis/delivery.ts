import { createHmac, timingSafeEqual } from 'node:crypto'

import sharp from 'sharp'

import { chartAlt, formatCell, planChart, type ChartPlan } from '../../shared/analysis'
import type { TurnChart, TurnResult } from './citations'
import { CHART_WIDTH, chartPng } from './render'

/** A drawn chart or table of an answer, ready for a chat app. */
export type ChatPiece =
  | { kind: 'chart'; ref: string; title: string; alt: string; plan: ChartPlan }
  | {
      kind: 'table'
      ref: string
      title: string
      alt: string
      plan: Extract<ChartPlan, { kind: 'table' }>
    }

/** The charts and tables of an answer, planned from its results. A chart that no longer fits is left out, with a warning. */
export function piecesOf(
  results: readonly Pick<TurnResult, 'ref' | 'result'>[],
  charts: readonly TurnChart[],
  language: string,
  warn: (message: string) => void = (m) => console.warn(m),
): ChatPiece[] {
  const pieces: ChatPiece[] = []
  for (const chart of charts) {
    const result = results.find((r) => r.ref === chart.spec.result)
    if (!result) {
      warn(`chart ${chart.ref}: its result ${chart.spec.result} is not in the answer`)
      continue
    }
    try {
      const plan = planChart(chart.spec, result.result)
      const alt = chartAlt(plan, language)
      pieces.push(
        plan.kind === 'table'
          ? { kind: 'table', ref: chart.ref, title: plan.title, alt, plan }
          : { kind: 'chart', ref: chart.ref, title: plan.title, alt, plan },
      )
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      warn(`chart ${chart.ref}: ${reason}`)
    }
  }
  return pieces
}

/** Rows a table shows in a chat; the panel shows the rest. */
export const CHAT_TABLE_ROWS = 15
const CELL_CHARS = 28

function cellText(value: string): string {
  return value.length > CELL_CHARS ? `${value.slice(0, CELL_CHARS - 1)}…` : value
}

/** The cells of a table as text, numbers formatted and right aligned. */
function tableCells(plan: Extract<ChartPlan, { kind: 'table' }>, language: string) {
  const head = plan.columns.map((c) => cellText(c.label))
  const body = plan.rows
    .slice(0, CHAT_TABLE_ROWS)
    .map((row) => plan.columns.map((c) => cellText(formatCell(row[c.key] ?? null, c, language))))
  const widths = plan.columns.map((_, i) =>
    Math.max(head[i]!.length, ...body.map((r) => r[i]!.length)),
  )
  const right = plan.columns.map((c) => c.role === 'measure')
  return { head, body, widths, right, more: Math.max(0, plan.rows.length - CHAT_TABLE_ROWS) }
}

/** A table in monospace text, for chat apps that show code blocks (Slack, Discord). */
export function monospaceTable(
  plan: Extract<ChartPlan, { kind: 'table' }>,
  language: string,
): string {
  const { head, body, widths, right, more } = tableCells(plan, language)
  const line = (cells: string[]) =>
    cells
      .map((c, i) => (right[i] ? c.padStart(widths[i]!) : c.padEnd(widths[i]!)))
      .join('  ')
      .trimEnd()
  const rows = [line(head), widths.map((w) => '-'.repeat(w)).join('  '), ...body.map(line)]
  if (more > 0) rows.push(`… +${more}`)
  return rows.join('\n')
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A table as a PNG, for chat apps whose text has no fixed width font (Telegram). */
export async function tablePng(
  plan: Extract<ChartPlan, { kind: 'table' }>,
  language: string,
): Promise<Buffer> {
  const { head, body, widths, right, more } = tableCells(plan, language)
  const charW = 8.6
  const rowH = 30
  const pad = 16
  // As wide as a chart at least, with the spare room between the columns, so a chat shows the
  // table and the chart of one answer at the same scale.
  const natural = widths.reduce((sum, w) => sum + w * charW, 0) + 2 * pad
  const spare = Math.max(0, CHART_WIDTH - natural - 24 * (widths.length - 1))
  const gap = widths.length > 1 ? 24 + spare / (widths.length - 1) : 24
  const xs: number[] = []
  let x = pad
  for (const w of widths) {
    xs.push(x)
    x += w * charW + gap
  }
  const width = Math.max(CHART_WIDTH, Math.ceil(x - gap + pad))
  const lines = [head, ...body]
  const height = 52 + lines.length * rowH + (more > 0 ? rowH : 0) + pad
  const text = (cells: string[], y: number, weight: number, color: string) =>
    cells
      .map((c, i) => {
        const anchorX = right[i] ? xs[i]! + widths[i]! * charW : xs[i]!
        return `<text x="${anchorX}" y="${y}" text-anchor="${right[i] ? 'end' : 'start'}" font-weight="${weight}" fill="${color}">${escapeXml(c)}</text>`
      })
      .join('')
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="DejaVu Sans Mono, monospace" font-size="14">`,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
    `<text x="${pad}" y="30" font-family="DejaVu Sans, sans-serif" font-size="16" font-weight="600" fill="#18181b">${escapeXml(plan.title)}</text>`,
    ...lines.map((cells, i) => {
      const y = 52 + i * rowH + 20
      const band =
        i > 0 && i % 2 === 0
          ? `<rect x="0" y="${y - 20}" width="${width}" height="${rowH}" fill="#f4f4f5"/>`
          : ''
      return band + text(cells, y, i === 0 ? 600 : 400, i === 0 ? '#52525b' : '#18181b')
    }),
    more > 0
      ? `<text x="${pad}" y="${52 + lines.length * rowH + 20}" fill="#52525b">… +${more}</text>`
      : '',
    '</svg>',
  ].join('')
  return sharp(Buffer.from(svg), { density: 144 }).png().toBuffer()
}

/** The PNG of one piece: a chart, or a table drawn as an image. */
export async function piecePng(piece: ChatPiece, language: string): Promise<Buffer> {
  if (piece.kind === 'table') return tablePng(piece.plan, language)
  if (piece.plan.kind === 'table') return tablePng(piece.plan, language)
  return chartPng(piece.plan, language)
}

/** Raised when a chart link cannot be signed: the panel secret is missing or short. */
export class ChartLinkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChartLinkError'
  }
}

function secretOf(env: NodeJS.ProcessEnv): string {
  const secret = env.LOOPGTM_PANEL_SECRET
  if (!secret || secret.length < 32) {
    throw new ChartLinkError(
      'LOOPGTM_PANEL_SECRET must be set (32+ characters) to sign chart links',
    )
  }
  return secret
}

const signatureOf = (secret: string, messageId: string, ref: string) =>
  createHmac('sha256', secret).update(`chart:${messageId}:${ref}`).digest('base64url')

/**
 * The public address of one chart's image. Chat apps fetch it with no session, so it carries a
 * signature of the message and the chart; nothing else can be read through it.
 */
export function chartImageUrl(
  origin: string,
  messageId: string,
  ref: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const sig = signatureOf(secretOf(env), messageId, ref)
  return `${origin}/api/chart-images/${messageId}/${ref}?sig=${sig}`
}

/** Whether a chart link's signature is the one the server gives. */
export function chartSignatureMatches(
  messageId: string,
  ref: string,
  sig: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expected = Buffer.from(signatureOf(secretOf(env), messageId, ref))
  const given = Buffer.from(sig)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** The panel page of one answer, where every number shows its source. */
export function answerUrl(origin: string, projectId: string, messageId: string): string {
  return `${origin}/answers?project=${projectId}&message=${messageId}`
}

const SOURCES_LABEL: Record<string, string> = {
  en: 'Where each number comes from',
  'pt-BR': 'De onde vem cada número',
}

/** The line under an answer that links to its numbers in the panel, in the project's language. */
export function sourcesLine(language: string, link: string): string {
  return `${SOURCES_LABEL[language] ?? SOURCES_LABEL.en}: ${link}`
}

/** A Slack block the app posts; only the kinds a chart message uses. */
export type SlackBlock =
  | {
      type: 'image'
      image_url: string
      alt_text: string
      title: { type: 'plain_text'; text: string }
    }
  | { type: 'section'; text: { type: 'mrkdwn'; text: string } }

const SLACK_TEXT_MAX = 2900

/**
 * The blocks that show an answer's charts and tables in Slack: a chart as an image Slack fetches
 * from the signed address, a table as monospace text (an image when it is too long for a block).
 */
export function slackBlocks(
  pieces: readonly ChatPiece[],
  language: string,
  imageUrl: (ref: string) => string,
): SlackBlock[] {
  return pieces.map((piece): SlackBlock => {
    if (piece.kind === 'table') {
      const table = `*${piece.title}*\n\`\`\`\n${monospaceTable(piece.plan, language)}\n\`\`\``
      if (table.length <= SLACK_TEXT_MAX)
        return { type: 'section', text: { type: 'mrkdwn', text: table } }
    }
    return {
      type: 'image',
      image_url: imageUrl(piece.ref),
      alt_text: piece.alt.slice(0, 1900),
      title: { type: 'plain_text', text: piece.title.slice(0, 1900) },
    }
  })
}

const DISCORD_TEXT_MAX = 1900

/**
 * The messages that show an answer's charts and tables in Discord: a chart as its image address,
 * which Discord shows as the image, a table as a code block. One message per piece, since a
 * message holds 2000 characters.
 */
export function discordMessages(
  pieces: readonly ChatPiece[],
  language: string,
  imageUrl: (ref: string) => string,
): string[] {
  return pieces.map((piece) => {
    if (piece.kind === 'table') {
      const table = `**${piece.title}**\n\`\`\`\n${monospaceTable(piece.plan, language)}\n\`\`\``
      if (table.length <= DISCORD_TEXT_MAX) return table
    }
    return `**${piece.title}**\n${imageUrl(piece.ref)}`
  })
}
