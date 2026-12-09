import { and, asc, eq, gte, inArray } from 'drizzle-orm'
import {
  createDreaming,
  type DreamRunReport,
  type DreamTrace,
  type Dreaming,
  type DreamingMemory,
  type DreamingModel,
} from 'loopzero-agents/dreaming'

import type { Database } from '../db'
import { botMessages } from '../db/schema'

/** Each night at 06:00 UTC, 03:00 in São Paulo, when nobody is talking to the bots. */
export const DREAM_SCHEDULE = '0 6 * * *'

/** How far back a dream reads: the week since the last weekly report. */
const LOOKBACK_DAYS = 7

/** Where the owner talks to a bot alone: what is said there is the owner's. */
const OWNER_CHANNELS = ['app', 'telegram']
/** Where other people may talk too: read as context, never as the owner's word. */
const GROUP_CHANNELS = ['group']

/**
 * The messages people wrote to one bot since `since`, oldest first, as a dream reads them. The
 * owner's own conversation is trusted; a group's messages are not, since anyone in it may write.
 * Routines and hand-offs are the bots talking, and are left out, as are the bot's answers. One
 * conversation on one day is one session, so a fact repeated across days counts as a recurrence.
 */
export async function ownerTraces(db: Database, botId: string, since: Date): Promise<DreamTrace[]> {
  const rows = await db
    .select({
      id: botMessages.id,
      channel: botMessages.channel,
      chatKey: botMessages.chatKey,
      text: botMessages.text,
      createdAt: botMessages.createdAt,
    })
    .from(botMessages)
    .where(
      and(
        eq(botMessages.botId, botId),
        eq(botMessages.role, 'owner'),
        inArray(botMessages.channel, [...OWNER_CHANNELS, ...GROUP_CHANNELS]),
        gte(botMessages.createdAt, since),
      ),
    )
    .orderBy(asc(botMessages.createdAt), asc(botMessages.id))
  return rows.map((row) => {
    const at = row.createdAt.toISOString()
    return {
      id: row.id,
      text: row.text,
      at,
      session: `${row.chatKey ?? 'owner'}:${at.slice(0, 10)}`,
      origin: 'interactive',
      trusted: OWNER_CHANNELS.includes(row.channel),
      source: `bot_messages#${row.id}`,
    }
  })
}

/**
 * The dream of one bot: it reads what the owner told the bot this week and consolidates it into
 * the bot's notes, replacing a note the owner since corrected. A single message is enough: the
 * owner says a thing once and expects it kept. It has no schedule of its own; the bot-dreams cron
 * runs it, once across replicas.
 */
export function botDreaming(
  db: Database,
  botId: string,
  deps: {
    dir: string
    memory: DreamingMemory
    model: DreamingModel
    onRun?: (report: DreamRunReport) => void
  },
): Dreaming {
  return createDreaming({
    dir: deps.dir,
    sources: [{ name: 'bot_messages', read: (since) => ownerTraces(db, botId, since) }],
    memory: deps.memory,
    model: deps.model,
    enabled: false,
    lookbackDays: LOOKBACK_DAYS,
    replaceObsolete: true,
    minTraces: 1,
    minSessions: 1,
    minScore: 0.5,
    ...(deps.onRun ? { onRun: deps.onRun } : {}),
  })
}
