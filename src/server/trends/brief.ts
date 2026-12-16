/**
 * The trend check: what is spreading now in the project's field, read before a promo video is
 * planned, so the film rides the conversation of the week instead of a pain everyone already uses.
 * It reads the week's news (Hacker News, Reddit and the project's feeds) and asks X search which
 * posts got the most engagement, then a model writes the brief. Every trend keeps at least two of
 * the links it was read from; a link the signals do not hold is dropped, so a brief never cites a
 * post nobody read.
 */
import { and, desc, eq, gte } from 'drizzle-orm'

import { trendBriefSchema, type TrendBrief } from '../../shared/trend-brief'
import type { Database } from '../db'
import { documents, trendBriefs } from '../db/schema'
import { modelChoices } from '../models/fallback'
import { runForResult } from '../models/run'
import { retryOnNoResult } from '../models/settle'
import { topNews } from '../news/store'
import { runXSearch, xSearchConfig, type XSearchConfig } from '../xsearch/search'

/** A brief older than this is read again before a film is planned. */
export const TREND_BRIEF_DAYS = 7
const DAY_MS = 86_400_000
const PRODUCT_CHARS = 600

export class TrendCheckError extends Error {
  override name = 'TrendCheckError'
}

export type TrendDeps = {
  now?: Date
  /** The week's ranked stories; the news store by default. */
  news?: (
    db: Database,
    projectId: string,
    now: Date,
  ) => Promise<{ title: string; url: string; sources: string[] }[]>
  /** X search over the last days; null when the instance has no xAI key. */
  xSearch?: ((question: string) => Promise<{ answer: string; citations: string[] }>) | null
  write?: (prompt: { system: string; message: string }) => Promise<TrendBrief>
  signal?: AbortSignal
}

/** The question X search is asked: the posts that spread most in the product's field this week. */
export function xTrendQuestion(product: string): string {
  return [
    'Which posts on X from the last 7 days got the most likes, reposts and bookmarks in this field:',
    product.slice(0, PRODUCT_CHARS),
    'For each post give its link, its author, the counts X shows, and the phrase or format that made it spread.',
    'Then list the lines about this field that people now mock or call overused, with links.',
  ].join('\n')
}

/** Keeps only the evidence whose address the signals hold, and the trends left with two of it. */
export function keepReadEvidence(brief: TrendBrief, signals: string): TrendBrief {
  const read = (url: string) => signals.includes(url.replace(/\/$/, ''))
  const trends = brief.trends
    .map((t) => ({ ...t, evidence: t.evidence.filter((e) => read(e.url)) }))
    .filter((t) => t.evidence.length >= 2)
  return { ...brief, trends }
}

/** The brief as text for a planner's sources. */
export function trendBriefText(brief: TrendBrief, at: Date): string {
  return [
    `### Trend brief, read ${at.toISOString().slice(0, 10)}`,
    ...brief.trends.flatMap((t) => [
      `- ${t.name}: ${t.spreading}`,
      `  Fit: ${t.fit}`,
      ...(t.vocabulary.length
        ? [`  Phrases: ${t.vocabulary.map((v) => JSON.stringify(v)).join(', ')}`]
        : []),
      ...t.evidence.map((e) => `  Evidence: ${e.url} (${e.signal})`),
    ]),
    ...(brief.saturated.length
      ? ['Overused, avoid:', ...brief.saturated.map((s) => `- ${s}`)]
      : []),
    ...(brief.skepticism.length
      ? ['Skepticism to answer, never feed:', ...brief.skepticism.map((s) => `- ${s}`)]
      : []),
  ].join('\n')
}

async function productOf(db: Database, projectId: string): Promise<string> {
  const [doc] = await db
    .select({ content: documents.content, state: documents.state })
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, 'product')))
  if (doc?.state !== 'ready' || !doc.content) {
    throw new TrendCheckError(
      'The product document is not written yet, so the field to read trends in is unknown',
    )
  }
  return doc.content
}

function defaultXSearch(db: Database, projectId: string, config: XSearchConfig | null) {
  if (!config) return null
  return async (question: string) => runXSearch(db, { projectId, question, config })
}

/** Reads the signals, writes the brief and stores it. */
export async function runTrendCheck(db: Database, projectId: string, deps: TrendDeps = {}) {
  const now = deps.now ?? new Date()
  const product = await productOf(db, projectId)
  const stories = await (deps.news ?? ((d, p, n) => topNews(d, p, n, 15)))(db, projectId, now)
  const xSearch =
    deps.xSearch === undefined ? defaultXSearch(db, projectId, xSearchConfig()) : deps.xSearch
  let x = 'X search is not set up on this instance (XAI_API_KEY).'
  if (xSearch) {
    try {
      const found = await xSearch(xTrendQuestion(product))
      x = [found.answer, ...found.citations.map((c) => `Link: ${c}`)].join('\n')
    } catch (error) {
      // The brief still comes from the news; why X is missing goes into it for the planner to see.
      x = `X search failed, so this brief has no X signal: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  const signals = [
    '## The week on Hacker News, Reddit and the project feeds',
    ...stories.map((s) => `- ${s.title} ${s.url} (${s.sources.join(', ')})`),
    '',
    '## X, the posts that spread most this week',
    x,
  ].join('\n')
  const system = [
    "You read what is spreading this week in a product's field, for the people who plan its promo videos.",
    'Use only the signals in the message. Every trend needs at least two links from them, copied exactly; never write a link, a count or an author the signals do not hold.',
    'Name the lines so many accounts already use that one more sounds like everyone, and what people mock or distrust.',
    'Say honestly how the product connects to each trend, from the product document; write "no fit" when it does not.',
    'Finish by calling submit_result.',
  ].join('\n')
  const message = ['## The product', product.slice(0, 4000), '', signals].join('\n')
  const write =
    deps.write ??
    (async (prompt) => {
      const run = await retryOnNoResult(
        () =>
          runForResult({
            name: 'trend-brief',
            ledger: { agent: 'trends', projectId },
            ...prompt,
            schema: trendBriefSchema,
            signal: deps.signal,
            choices: modelChoices(),
          }),
        { signal: deps.signal },
      )
      return run.result
    })
  const brief = keepReadEvidence(await write({ system, message }), signals)
  if (brief.trends.length === 0) {
    throw new TrendCheckError('No trend in the brief kept two links that the signals hold')
  }
  const [row] = await db
    .insert(trendBriefs)
    .values({ projectId, brief, signals, createdAt: now })
    .returning()
  return row!
}

/** The newest brief of the project read within `TREND_BRIEF_DAYS`, or null. */
export async function latestTrendBrief(db: Database, projectId: string, now = new Date()) {
  const [row] = await db
    .select()
    .from(trendBriefs)
    .where(
      and(
        eq(trendBriefs.projectId, projectId),
        gte(trendBriefs.createdAt, new Date(now.getTime() - TREND_BRIEF_DAYS * DAY_MS)),
      ),
    )
    .orderBy(desc(trendBriefs.createdAt))
    .limit(1)
  return row ?? null
}
