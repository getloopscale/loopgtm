/**
 * Reads what people say on X through xAI's `x_search` tool, the official way to search X with a
 * model that picks the relevant posts. Each search is booked in the usage ledger under a month cap.
 */
import { and, eq, gte, lt, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { usageEvents } from '../db/schema'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** The cheapest Grok model that answered x_search on 2026-12-06. */
const DEFAULT_MODEL = 'grok-4.3'
/** A product choice: the test of 2026-12-06 cost about US$0.10 per search. */
const DEFAULT_MONTHLY_CAP_USD = 10
/** How far back a search reads: Scout's job is this week's talk. */
const DEFAULT_DAYS = 7
/** xAI reports cost in ticks of one ten-billionth of a dollar. */
const TICKS_PER_USD = 1e10

export type XSearchConfig = { apiKey: string; model: string; days: number; monthlyCapUsd: number }

export type XSearchResult = {
  answer: string
  /** The addresses of the posts the answer is based on. */
  citations: string[]
  postsRead: number
  inputTokens: number
  outputTokens: number
  costUsd: number
}

/** The X search settings, or null when XAI_API_KEY is not set. */
export function xSearchConfig(env: NodeJS.ProcessEnv = process.env): XSearchConfig | null {
  if (!env.XAI_API_KEY) return null
  const cap = Number(env.XAI_MONTHLY_USD)
  return {
    apiKey: env.XAI_API_KEY,
    model: env.XAI_SEARCH_MODEL || DEFAULT_MODEL,
    days: DEFAULT_DAYS,
    monthlyCapUsd: env.XAI_MONTHLY_USD && Number.isFinite(cap) ? cap : DEFAULT_MONTHLY_CAP_USD,
  }
}

const day = (d: Date) => d.toISOString().slice(0, 10)

/** One question to Grok with the x_search tool, over the last `days` days. */
export async function searchX(
  question: string,
  opts: { apiKey: string; model: string; days: number; now?: Date; fetch?: Fetch },
): Promise<XSearchResult> {
  const fetch = opts.fetch ?? globalThis.fetch
  const now = opts.now ?? new Date()
  const from = new Date(now.getTime() - opts.days * 86_400_000)
  const res = await fetch('https://api.x.ai/v1/responses', {
    method: 'POST',
    headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: opts.model,
      input: [{ role: 'user', content: question }],
      tools: [{ type: 'x_search', from_date: day(from) }],
      max_turns: 3,
    }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`xAI x_search failed (${res.status}): ${body.slice(0, 300) || res.statusText}`)
  }
  const data = (await res.json()) as {
    output?: { type?: string; content?: { text?: string }[] }[]
    citations?: string[]
    usage?: {
      input_tokens?: number
      output_tokens?: number
      cost_in_usd_ticks?: number
      server_side_tool_usage_details?: { x_posts_fetched?: number }
    }
  }
  const answer = (data.output ?? [])
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content ?? [])
    .map((c) => c.text ?? '')
    .join('')
  return {
    answer,
    citations: data.citations ?? [],
    postsRead: data.usage?.server_side_tool_usage_details?.x_posts_fetched ?? 0,
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
    costUsd: (data.usage?.cost_in_usd_ticks ?? 0) / TICKS_PER_USD,
  }
}

function monthOf(now: Date) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  return { from, to }
}

/** What X searches cost in the calendar month (UTC) of `now`. */
export async function xSpentThisMonth(db: Database, now = new Date()): Promise<number> {
  const { from, to } = monthOf(now)
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${usageEvents.costUsd}), 0)` })
    .from(usageEvents)
    .where(and(eq(usageEvents.provider, 'xai'), gte(usageEvents.at, from), lt(usageEvents.at, to)))
  return Number(row?.total ?? 0)
}

/**
 * Runs one X search for a project when this month's X searches are still under the cap, and books
 * what it cost. The price is known only after the call, so the month can pass the cap by at most
 * one search.
 */
export async function runXSearch(
  db: Database,
  input: { projectId: string; question: string; config: XSearchConfig; now?: Date },
  search: (question: string, config: XSearchConfig) => Promise<XSearchResult> = (q, c) =>
    searchX(q, c),
): Promise<XSearchResult> {
  const now = input.now ?? new Date()
  const spent = await xSpentThisMonth(db, now)
  if (spent >= input.config.monthlyCapUsd) {
    throw new Error(
      `X search spent US$${spent.toFixed(2)} this month and reached its month cap of US$${input.config.monthlyCapUsd} (XAI_MONTHLY_USD)`,
    )
  }
  const result = await search(input.question, input.config)
  await db.insert(usageEvents).values({
    projectId: input.projectId,
    agent: 'x-search',
    kind: 'api',
    provider: 'xai',
    model: input.config.model,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    costUsd: result.costUsd,
    at: now,
  })
  return result
}
