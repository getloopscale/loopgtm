import type { Citation, ResolvedAnswer, TurnChart, TurnResult, Workbench } from './citations'
import { resolveAnswer, unsupportedNumbers } from './citations'
import type { MetricQuery } from './catalog'
import { describeResult } from './tools'

/** The data tools the catalog replaces; geo_visibility stays for what each answer said. */
export const REPLACED_TOOLS: readonly string[] = ['analytics', 'rankings']

export { isAnalyst } from '../../shared/analysis'

/** What an analyst bot is told about numbers, charts and tables. */
export const ANALYST_RULES = `## Numbers, charts and tables
- Every number about the project comes from query_metric. Write it as the cite token the result gives, such as [[q1.last.visits]]; the server writes the value in. Never type a number yourself: not a rounded one, not a sum, a difference or a share you worked out. The results already carry totals, latest, previous, change and change in %. Dates, and the number of weeks or days the owner asked about, may be written.
- Weekly metrics are complete weeks, Monday to Sunday in UTC, unless the owner asks about the week in progress.
- When a trend, a comparison or several values answer the question, draw it with make_chart and put its token, such as [[c1]], on its own line. One chart is usually enough; a table when exact values matter. No Markdown tables.
- A total per channel, source or page over the period is make_chart with x set to that dimension and total true. A title that says total never sits on weekly rows.
- When no metric has the data, say so plainly and name what is missing. Never estimate.
- Say in a few words where the numbers come from (the source of the result).`

/** What an analyst turn read, drew and answered, for the panel and the chat apps. */
export type TurnAnalysis = {
  /** The project's language, which numbers, dates and chart labels are written in. */
  language: string
  /** The answer with its tokens, so the panel can tie each number to its result. */
  template: string
  citations: Citation[]
  results: TurnResult[]
  charts: TurnChart[]
  /** Numbers the model typed that no result holds, sent with a warning. */
  unverified: string[]
  /** Metrics asked for that had no data. */
  missing: { query: MetricQuery; reason: string }[]
}

/** A bot's answer: the text chat apps show, and the analysis behind it when the bot is an analyst. */
export type BotAnswer = { text: string; analysis: TurnAnalysis | null }

/** What is wrong with a draft: typed numbers and tokens that name nothing. */
export function draftProblems(
  resolved: ResolvedAnswer,
  bench: Workbench,
  question: string,
): { typed: string[]; unknown: string[] } {
  return {
    typed: unsupportedNumbers(resolved.template, { question, toolOutputs: bench.toolOutputs }),
    unknown: resolved.unknownTokens,
  }
}

/** The message that asks the model to rewrite a draft that typed numbers, with what it read. */
export function rewriteRequest(
  question: string,
  draft: string,
  problems: { typed: string[]; unknown: string[] },
  bench: Workbench,
): string {
  return [
    question,
    '',
    'You already answered this, but the answer cannot be sent as it is:',
    '',
    draft,
    '',
    problems.typed.length > 0
      ? `It typed numbers that no result holds: ${problems.typed.join(', ')}. Write each number as a cite token from a result, or leave it out.`
      : '',
    problems.unknown.length > 0
      ? `These tokens name nothing: ${problems.unknown.join(', ')}. Use only tokens a result gives.`
      : '',
    bench.results.length > 0
      ? `What you read so far, with its tokens:\n${bench.results.map((r) => describeResult(r.ref, r.result)).join('\n')}`
      : 'You have read no metric yet: call query_metric for the numbers.',
    bench.charts.length > 0
      ? `Charts already drawn: ${bench.charts.map((c) => `[[${c.ref}]] (${c.spec.title})`).join(', ')}.`
      : '',
    'Write the answer again, complete, for the owner.',
  ]
    .filter(Boolean)
    .join('\n')
}

const WARNING: Record<string, (typed: string[]) => string> = {
  en: (typed) => `⚠️ Not verified: ${typed.join(', ')} did not come from a stored result.`,
  'pt-BR': (typed) => `⚠️ Não verificado: ${typed.join(', ')} não veio de um resultado guardado.`,
}

/**
 * Runs an analyst's turn to an answer the owner can trust: the draft's tokens become values, and a
 * draft that typed numbers is written once more with what the turn read. If the second draft still
 * types numbers, it goes out with a warning naming them.
 */
const PORTUGUESE = new Set(
  'de do da dos das que os as não nao como quanto quantos quantas qual quais semana semanas última últimas ultima ultimas mostre mostra mês mes cadastros visitas foi foram em para por uma um'.split(
    ' ',
  ),
)
const ENGLISH = new Set(
  'the of how many much what which week weeks last did was were show me compare with and for to in signups visits'.split(
    ' ',
  ),
)

/**
 * The language a bot answers in: the one the owner wrote the question in, which the prompt asks the
 * model to follow, so the numbers, the chart labels and the panel link line match the text. LoopGTM
 * writes English and Brazilian Portuguese; a question that names neither keeps the project's.
 */
export function replyLanguage(question: string, projectLanguage: string): string {
  const words = question.toLowerCase().match(/\p{L}+/gu) ?? []
  const pt = words.filter((w) => PORTUGUESE.has(w)).length
  const en = words.filter((w) => ENGLISH.has(w)).length
  if (pt >= 2 && pt > en) return 'pt-BR'
  if (en >= 2 && en > pt) return 'en'
  return projectLanguage
}

export async function analystAnswer(input: {
  question: string
  language: string
  bench: Workbench
  run: (message: string) => Promise<string>
}): Promise<BotAnswer> {
  const { bench, language, question } = input
  const first = await input.run(question)
  let resolved = resolveAnswer(first, bench, language)
  let problems = draftProblems(resolved, bench, question)
  if (problems.typed.length > 0 || problems.unknown.length > 0) {
    const second = await input.run(rewriteRequest(question, first, problems, bench))
    resolved = resolveAnswer(second, bench, language)
    problems = draftProblems(resolved, bench, question)
  }
  const unverified = [...problems.typed, ...problems.unknown]
  const warn = WARNING[language] ?? WARNING.en!
  const text = unverified.length > 0 ? `${resolved.text}\n\n${warn(unverified)}` : resolved.text
  return {
    text,
    analysis: {
      language,
      template: resolved.template,
      citations: resolved.citations,
      results: [...bench.results],
      charts: [...bench.charts],
      unverified,
      missing: [...bench.missing],
    },
  }
}
