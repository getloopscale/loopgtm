import { and, asc, eq, gte, isNull, lt, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { usageEvents } from '../db/schema'

export type UsageEvent = {
  projectId: string | null
  agent: string
  kind: 'model' | 'api'
  provider: string
  model: string
  inputTokens: number
  outputTokens: number
  /** Null when the price is unknown. */
  costUsd: number | null
  at?: Date
}

export type AgentMonth = {
  agent: string
  calls: number
  inputTokens: number
  outputTokens: number
  /** The sum of the priced calls only. */
  costUsd: number
  /** Calls whose price is unknown, which `costUsd` does not include. */
  unpriced: number
}

/** The tokens and price of an agent run, as `AgentRunner.run` reports them. */
export function usageOfRun(run: {
  cost: number
  costUnknown?: true
  tokens: number
  tokensInput?: number
  tokensOutput?: number
}): { inputTokens: number; outputTokens: number; costUsd: number | null } {
  const split = run.tokensInput !== undefined || run.tokensOutput !== undefined
  return {
    inputTokens: split ? (run.tokensInput ?? 0) : run.tokens,
    outputTokens: split ? (run.tokensOutput ?? 0) : 0,
    costUsd: run.costUnknown ? null : run.cost,
  }
}

export async function recordUsage(db: Database, event: UsageEvent) {
  await db.insert(usageEvents).values({ ...event, at: event.at ?? new Date() })
}

/** Each agent's calls, tokens and priced cost in a calendar month (UTC), one project or all. */
export async function monthlyUsage(
  db: Database,
  opts: { month: string; projectId?: string | null },
): Promise<AgentMonth[]> {
  const from = new Date(`${opts.month}-01T00:00:00Z`)
  if (Number.isNaN(from.getTime())) throw new Error(`Not a month: ${opts.month}`)
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1))
  const scope =
    opts.projectId === undefined
      ? undefined
      : opts.projectId === null
        ? isNull(usageEvents.projectId)
        : eq(usageEvents.projectId, opts.projectId)
  const rows = await db
    .select({
      agent: usageEvents.agent,
      calls: sql<number>`count(*)::int`,
      inputTokens: sql<number>`coalesce(sum(${usageEvents.inputTokens}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${usageEvents.outputTokens}), 0)::int`,
      costUsd: sql<number>`coalesce(sum(${usageEvents.costUsd}), 0)::float8`,
      unpriced: sql<number>`count(*) filter (where ${usageEvents.costUsd} is null)::int`,
    })
    .from(usageEvents)
    .where(and(gte(usageEvents.at, from), lt(usageEvents.at, to), scope))
    .groupBy(usageEvents.agent)
    .orderBy(asc(usageEvents.agent))
  return rows
}
