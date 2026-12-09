import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { bots } from '../db/schema'

/** The newest message of a bot's conversation, from the owner or the bot. */
export type LastMessage = { role: 'owner' | 'bot'; text: string; createdAt: string }

/** What the team list shows under each bot. */
export type BotActivity = { lastMessage: LastMessage | null; unread: number }

/**
 * For each bot of the project, its newest message and how many of its replies came after the owner
 * last opened the conversation, keyed by bot id. Replies from routines and Telegram count too.
 */
export async function teamActivity(
  db: Database,
  projectId: string,
): Promise<Map<string, BotActivity>> {
  const result = await db.execute<{
    bot_id: string
    role: string | null
    text: string | null
    created_at: string | Date | null
    unread: string | number
  }>(sql`
    select b.id as bot_id, last.role, last.text, last.created_at,
      (select count(*) from bot_messages m
        where m.bot_id = b.id and m.role = 'bot' and m.created_at > b.last_read_at) as unread
    from bots b
    left join lateral (
      select role, text, created_at from bot_messages m
      where m.bot_id = b.id
      order by m.created_at desc, m.id desc
      limit 1
    ) last on true
    where b.project_id = ${projectId}
  `)
  const activity = new Map<string, BotActivity>()
  for (const row of result.rows) {
    const lastMessage =
      row.role === null || row.text === null || row.created_at === null
        ? null
        : {
            role: row.role === 'owner' ? ('owner' as const) : ('bot' as const),
            text: row.text,
            createdAt: new Date(row.created_at).toISOString(),
          }
    activity.set(row.bot_id, { lastMessage, unread: Number(row.unread) })
  }
  return activity
}

/** Marks a bot's conversation as read up to `now`; false when the project has no such bot. */
export async function markRead(
  db: Database,
  projectId: string,
  handle: string,
  now = new Date(),
): Promise<boolean> {
  const updated = await db
    .update(bots)
    .set({ lastReadAt: now })
    .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
    .returning({ id: bots.id })
  return updated.length > 0
}
