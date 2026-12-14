/**
 * A paid provider's spend in the calendar month (UTC), for every project together since they share
 * one key, booked in the usage ledger before the provider is asked, under the provider's month cap.
 */
import { and, eq, gte, lt, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { usageEvents } from '../db/schema'

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
const nextMonthStart = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))

/** What a provider cost this calendar month (UTC). */
export async function spentThisMonth(db: Database, provider: string, now = new Date()) {
  const [row] = await db
    .select({ usd: sql<number>`coalesce(sum(${usageEvents.costUsd}), 0)::float8` })
    .from(usageEvents)
    .where(
      and(
        eq(usageEvents.provider, provider),
        gte(usageEvents.at, monthStart(now)),
        lt(usageEvents.at, nextMonthStart(now)),
      ),
    )
  return row?.usd ?? 0
}

/**
 * Books a cost in the usage ledger if it fits under the provider's month cap, and returns the
 * booking, or null when it does not fit. A transaction lock per provider makes concurrent bookings
 * take turns, so the sum each one reads includes the others.
 */
export async function reserveMonthSpend(
  db: Database,
  opts: {
    provider: string
    projectId: string
    model: string
    costUsd: number
    capUsd: number
    now?: Date
  },
): Promise<string | null> {
  const now = opts.now ?? new Date()
  return db.transaction(async (tx) => {
    const lock = `${opts.provider}-month-cap`
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lock}))`)
    const spent = await spentThisMonth(tx as unknown as Database, opts.provider, now)
    if (spent + opts.costUsd > opts.capUsd) return null
    const [row] = await tx
      .insert(usageEvents)
      .values({
        projectId: opts.projectId,
        agent: 'video',
        kind: 'api',
        provider: opts.provider,
        model: opts.model,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: opts.costUsd,
        at: now,
      })
      .returning({ id: usageEvents.id })
    return row!.id
  })
}

/** Removes a booking for a call the provider never served. */
export async function releaseMonthSpend(db: Database, reservation: string) {
  await db.delete(usageEvents).where(eq(usageEvents.id, reservation))
}
