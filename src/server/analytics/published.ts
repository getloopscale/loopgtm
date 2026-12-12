import { and, eq, gte, ne, sql } from 'drizzle-orm'

import { BRAND_CHANNEL } from '../../shared/brand'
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
        // An approved brand kit change is "published" in the queue, but nothing went out.
        ne(drafts.channel, BRAND_CHANNEL),
        gte(drafts.publishedAt, new Date(`${from}T00:00:00Z`)),
      ),
    )
    .groupBy(week, drafts.agent, drafts.channel)
    .orderBy(week, drafts.agent, drafts.channel)
  return rows
}
