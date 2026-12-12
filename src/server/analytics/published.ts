import { and, eq, gte, lt, notInArray, sql } from 'drizzle-orm'

import { NOT_PUBLISHED_CHANNELS } from '../../shared/meetings'
import type { PublishedWeekView } from '../../shared/panel'
import type { Database } from '../db'
import { drafts } from '../db/schema'

export type WeekPublished = PublishedWeekView

/**
 * Items published per week (starting Monday, in UTC), agent and channel, from `from` on, so the
 * analytics page can put what went out next to the numbers that week.
 */
export async function publishedByWeek(
  db: Database,
  projectId: string,
  from: string,
): Promise<WeekPublished[]> {
  const week = sql<string>`to_char(date_trunc('week', ${drafts.publishedAt} at time zone 'UTC'), 'YYYY-MM-DD')`
  const rows = await db
    .select({
      week,
      agent: drafts.agent,
      channel: drafts.channel,
      published: sql<number>`count(*)`.mapWith(Number),
    })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.status, 'published'),
        // An approved brand kit change or meeting action is "published" in the queue, but nothing
        // went out.
        notInArray(drafts.channel, [...NOT_PUBLISHED_CHANNELS]),
        gte(drafts.publishedAt, new Date(`${from}T00:00:00Z`)),
      ),
    )
    .groupBy(week, drafts.agent, drafts.channel)
    .orderBy(week, drafts.agent, drafts.channel)
  return rows
}

export type DayPublished = { day: string; channel: string; published: number }

/**
 * Items published per day (UTC) and channel, from `from` to `to` inclusive, so the overview can
 * mark the days something went out on the visits chart.
 */
export async function publishedByDay(
  db: Database,
  projectId: string,
  from: string,
  to: string,
): Promise<DayPublished[]> {
  const day = sql<string>`to_char(${drafts.publishedAt} at time zone 'UTC', 'YYYY-MM-DD')`
  return db
    .select({ day, channel: drafts.channel, published: sql<number>`count(*)`.mapWith(Number) })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.status, 'published'),
        notInArray(drafts.channel, [...NOT_PUBLISHED_CHANNELS]),
        gte(drafts.publishedAt, new Date(`${from}T00:00:00Z`)),
        lt(drafts.publishedAt, new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000)),
      ),
    )
    .groupBy(day, drafts.channel)
    .orderBy(day, drafts.channel)
}
