import {
  formatValue,
  type ChartSpec,
  type MetricResult as SharedResult,
  type Stat,
  type Unit,
} from '../../shared/analysis'
import type { MetricQuery, MetricResult } from './catalog'

/** A metric read in one turn, under the reference the model cites it by (`q1`, `q2`...). */
export type TurnResult = { ref: string; query: MetricQuery; result: MetricResult; readAt: Date }

/** A chart or table asked for in one turn (`c1`, `c2`...), drawn from one of the turn's results. */
export type TurnChart = { ref: string; spec: ChartSpec }

/** One number of an answer and where it came from. */
export type Citation = {
  token: string
  result: string
  /** A row number, from 1, or the key of a figure worked out from the rows (`total`, `last`...). */
  at: string
  column: string
  value: number
  unit: Unit | Stat['unit']
  signed: boolean
  text: string
}

/**
 * What one bot turn read and drew. The tools write to it while the model works; the answer is
 * checked against it before it is sent.
 */
export class Workbench {
  readonly results: TurnResult[] = []
  readonly charts: TurnChart[] = []
  /** What other tools answered in this turn: numbers copied from them have a source too. */
  readonly toolOutputs: string[] = []
  /** Metrics asked for that the catalog could not answer, kept so the owner sees what is missing. */
  readonly missing: { query: MetricQuery; reason: string }[] = []

  addResult(query: MetricQuery, result: MetricResult, readAt = new Date()): TurnResult {
    const entry = { ref: `q${this.results.length + 1}`, query, result, readAt }
    this.results.push(entry)
    return entry
  }

  addChart(spec: ChartSpec): TurnChart {
    const entry = { ref: `c${this.charts.length + 1}`, spec }
    this.charts.push(entry)
    return entry
  }

  result(ref: string): TurnResult | undefined {
    return this.results.find((r) => r.ref === ref)
  }
}

/**
 * What a cited number is looked up in: results by ref, and the charts placed. A turn's
 * `Workbench` is one; a meeting's pack, built before any model call, is another.
 */
export type CitationBench = {
  result(ref: string): { result: Pick<SharedResult, 'columns' | 'rows' | 'stats'> } | undefined
  readonly charts: readonly { ref: string }[]
}

/** `[[q1.3.visits]]` (row 3) or `[[q1.last.visits]]` (a figure); `[[c1]]` places a chart. */
const NUMBER_TOKEN = /\[\[(q\d+)\.([a-z0-9_]+)\.([a-z0-9_]+)\]\]/g
const CHART_TOKEN = /\[\[(c\d+)\]\]/g
const ANY_TOKEN = /\[\[[^\]\n]{1,80}\]\]/g
/**
 * A short heading line ("**Chart**", "### Table") whose only content is the chart token below it.
 * The chart shows its own title, and in a chat the chart goes out after the text, so the heading
 * would be left alone with nothing under it.
 */
const CHART_LABEL =
  /^[ \t]*(?:#{1,6}[ \t]+[^\n#*[\]]{1,40}|\*\*[^\n*[\]]{1,40}\*\*:?)[ \t]*\n(?:[ \t]*\n)*(?=[ \t]*\[\[c\d+\]\][ \t]*$)/gm

/** One line of a Markdown table, and one whose cells are all empty (pipes, dashes, colons, spaces). */
const TABLE_LINE = /^[ \t]*\|.*$/
const EMPTY_TABLE_LINE = /^[ \t]*\|[ \t|:-]*$/

/** A short heading left with nothing under it before the next heading or the end of the answer. */
const BARE_HEADING =
  /^[ \t]*(?:#{1,6}[ \t]+[^\n]{1,60}|\*\*[^\n*]{1,60}\*\*:?)[ \t]*\n?(?:[ \t]*\n)*(?=$(?![\s\S])|[ \t]*#{1,6}[ \t])/gm

/**
 * Takes out what would show as an empty box: a Markdown table with no value in any cell (a model
 * that may not type numbers sometimes leaves one), and the heading that only labeled it.
 */
function withoutEmptyTables(answer: string): string {
  const lines = answer.split('\n')
  const kept: string[] = []
  for (let i = 0; i < lines.length;) {
    if (!TABLE_LINE.test(lines[i]!)) {
      kept.push(lines[i++]!)
      continue
    }
    const start = i
    while (i < lines.length && TABLE_LINE.test(lines[i]!)) i++
    const table = lines.slice(start, i)
    if (!table.every((line) => EMPTY_TABLE_LINE.test(line))) kept.push(...table)
  }
  const cleaned = kept.join('\n')
  return cleaned === answer ? answer : cleaned.replace(BARE_HEADING, '').trim()
}

/** The token a model writes for one value. */
export const cellToken = (ref: string, at: string | number, column: string) =>
  `[[${ref}.${at}.${column}]]`

/** The value a token names (`ref`, row or figure, column), or null when the bench holds none. */
export function lookupCitation(
  bench: CitationBench,
  ref: string,
  at: string,
  column: string,
): Omit<Citation, 'token' | 'text'> | null {
  const entry = bench.result(ref)
  if (!entry) return null
  if (/^\d+$/.test(at)) {
    const row = entry.result.rows[Number(at) - 1]
    const col = entry.result.columns.find((c) => c.key === column)
    const value = row?.[column]
    if (!col || col.role !== 'measure' || typeof value !== 'number') return null
    return {
      result: ref,
      at,
      column,
      value,
      unit: col.unit,
      signed: col.key === 'change',
    }
  }
  const stat = entry.result.stats.find((s) => s.key === at && s.column === column)
  if (!stat) return null
  return { result: ref, at, column, value: stat.value, unit: stat.unit, signed: stat.signed }
}

export type ResolvedAnswer = {
  /** The answer as chat apps show it: every token replaced by its value, chart tokens removed. */
  text: string
  /** The answer with its number tokens kept, for the panel to show where each number came from. */
  template: string
  citations: Citation[]
  /** Tokens that name no value of this turn. */
  unknownTokens: string[]
}

/** Replaces each cited value with its formatted number, in the project's language. */
export function resolveAnswer(
  draft: string,
  bench: CitationBench,
  language: string,
): ResolvedAnswer {
  const answer = withoutEmptyTables(draft.replace(CHART_LABEL, ''))
  const citations: Citation[] = []
  const unknownTokens: string[] = []
  const charts = new Set(bench.charts.map((c) => c.ref))
  const withNumbers = answer.replace(
    NUMBER_TOKEN,
    (token, ref: string, at: string, column: string) => {
      const found = lookupCitation(bench, ref, at, column)
      if (!found) {
        unknownTokens.push(token)
        return token
      }
      const text = formatValue(found.value, found.unit, language, found.signed)
      citations.push({ token, text, ...found })
      return text
    },
  )
  const template = answer.replace(CHART_TOKEN, (token, ref: string) => {
    if (!charts.has(ref)) unknownTokens.push(token)
    return token
  })
  const text = withNumbers
    .replace(CHART_TOKEN, '')
    .replace(ANY_TOKEN, (token) => {
      if (!unknownTokens.includes(token)) unknownTokens.push(token)
      return ''
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { text, template, citations, unknownTokens }
}

const MONTHS =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|fev|abr|ago|set|out|dez'
const PERIOD_WORDS =
  'weeks?|days?|months?|hours?|minutes?|years?|semanas?|dias?|m[eê]s|meses|horas?|minutos?|anos?'

/** The numbers written in a text, as written. */
export function numbersIn(text: string): string[] {
  return text.match(/\d+(?:[.,]\d+)*/g) ?? []
}

/** The values a written number may stand for: `1,234` is 1234 in English and 1.234 in Portuguese. */
export function readings(written: string): number[] {
  const out = new Set<number>()
  const plain = Number(written)
  if (Number.isFinite(plain)) out.add(plain)
  const en = Number(written.replace(/,/g, ''))
  if (Number.isFinite(en)) out.add(en)
  const pt = Number(written.replace(/\./g, '').replace(',', '.'))
  if (Number.isFinite(pt)) out.add(pt)
  return [...out]
}

/** The text without what may hold a digit and is not a figure: tokens, code, links, dates, ids. */
function withoutNonFigures(text: string): string {
  return (
    text
      .replace(ANY_TOKEN, ' ')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`\n]*`/g, ' ')
      .replace(/\]\([^)]*\)/g, '] ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\b/g, ' ')
      .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
      .replace(new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi'), ' ')
      .replace(
        new RegExp(`\\b\\d{1,2}(?:º|st|nd|rd|th)?\\s+(?:de\\s+)?(?:${MONTHS})\\b`, 'gi'),
        ' ',
      )
      .replace(/\b(?:19|20)\d{2}\b/g, ' ')
      .replace(/^\s*\d+[.)]\s/gm, ' ')
      .replace(new RegExp(`\\b\\d{1,2}\\s+(?:${PERIOD_WORDS})\\b`, 'gi'), ' ')
      // Names that carry a digit: q4, h1, gpt-5, 4xx, @bot2.
      .replace(/[@#]?\p{L}[\p{L}_-]*\d[\p{L}\d_-]*/gu, ' ')
      .replace(/\b\d+[\p{L}_][\p{L}\d_-]*/gu, ' ')
  )
}

/**
 * The numbers of an answer that no result of the turn holds: typed by the model rather than cited.
 * A number the owner wrote in the question, or that another tool answered, has a source and passes.
 */
export function unsupportedNumbers(
  template: string,
  context: { question: string; toolOutputs: readonly string[] },
): string[] {
  const known = new Set<number>()
  for (const source of [context.question, ...context.toolOutputs]) {
    for (const n of numbersIn(source)) for (const v of readings(n)) known.add(v)
  }
  const out: string[] = []
  for (const written of numbersIn(withoutNonFigures(template))) {
    if (readings(written).some((v) => known.has(v))) continue
    if (!out.includes(written)) out.push(written)
  }
  return out
}

/** A piece of an answer as the panel shows it: Markdown text, or a chart placed by its token. */
export type AnswerPart = { kind: 'text'; markdown: string } | { kind: 'chart'; ref: string }

/** The address a cited number links to in the panel's Markdown: its place in the citations. */
export const citeHref = (index: number) => `#cite-${index}`

/**
 * An answer's template as the panel shows it: each number a link to its citation, each chart in
 * its place. Charts the answer drew but never placed come at the end, so none is lost.
 */
export function panelAnswer(
  template: string,
  bench: CitationBench,
  language: string,
): { parts: AnswerPart[]; citations: Citation[] } {
  const citations: Citation[] = []
  const linked = template.replace(
    NUMBER_TOKEN,
    (token, ref: string, at: string, column: string) => {
      const found = lookupCitation(bench, ref, at, column)
      if (!found) return ''
      const text = formatValue(found.value, found.unit, language, found.signed)
      citations.push({ token, text, ...found })
      return `[${text}](${citeHref(citations.length - 1)})`
    },
  )
  const charts = new Set(bench.charts.map((c) => c.ref))
  const placed = new Set<string>()
  const parts: AnswerPart[] = []
  let from = 0
  const pushText = (raw: string) => {
    const markdown = raw.replace(ANY_TOKEN, '').trim()
    if (markdown) parts.push({ kind: 'text', markdown })
  }
  for (const match of linked.matchAll(CHART_TOKEN)) {
    pushText(linked.slice(from, match.index))
    const ref = match[1]!
    if (charts.has(ref) && !placed.has(ref)) {
      parts.push({ kind: 'chart', ref })
      placed.add(ref)
    }
    from = match.index + match[0].length
  }
  pushText(linked.slice(from))
  for (const chart of bench.charts) {
    if (!placed.has(chart.ref)) parts.push({ kind: 'chart', ref: chart.ref })
  }
  return { parts, citations }
}
