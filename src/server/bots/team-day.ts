/**
 * What the team did in the last 24 hours, read from the database: the cards that went out, wait or
 * broke, the articles and each routine run. The daily report reads this instead of guessing; on
 * 2026-12-14 it called the traffic data missing and never saw that the article routine wrote
 * nothing.
 */
import { and, desc, eq, gte, inArray, or } from 'drizzle-orm'

import type { Database } from '../db'
import { articles, botRoutineRuns, botRoutines, bots, drafts } from '../db/schema'

const DAY_MS = 86_400_000
/** How long a failed card stays on the list: a week, so one that broke on Friday is seen on Monday. */
const PROBLEM_DAYS = 7
const ANSWER_CHARS = 600

const firstLine = (text: string) =>
  (text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 160)

export type TeamDay = {
  since: string
  published: { channel: string; bot: string; text: string; url: string | null }[]
  waiting: { channel: string; bot: string; text: string }[]
  problems: { channel: string; bot: string; status: string; text: string; error: string | null }[]
  articles: { topic: string; state: string; slug: string | null; error: string | null }[]
  routines: {
    bot: string
    instruction: string
    state: string
    answer: string | null
    error: string | null
  }[]
}

export async function teamDay(db: Database, projectId: string, now = new Date()): Promise<TeamDay> {
  const since = new Date(now.getTime() - DAY_MS)
  const card = { channel: drafts.channel, bot: drafts.agent, body: drafts.body }
  const [published, waiting, problems, written, runs] = await Promise.all([
    db
      .select({ ...card, url: drafts.externalUrl })
      .from(drafts)
      .where(
        and(
          eq(drafts.projectId, projectId),
          eq(drafts.status, 'published'),
          gte(drafts.publishedAt, since),
        ),
      )
      .orderBy(drafts.publishedAt),
    db
      .select(card)
      .from(drafts)
      .where(and(eq(drafts.projectId, projectId), eq(drafts.status, 'draft')))
      .orderBy(drafts.createdAt),
    db
      .select({ ...card, status: drafts.status, error: drafts.error })
      .from(drafts)
      .where(
        and(
          eq(drafts.projectId, projectId),
          inArray(drafts.status, ['failed', 'needs_check']),
          gte(drafts.createdAt, new Date(now.getTime() - PROBLEM_DAYS * DAY_MS)),
        ),
      )
      .orderBy(drafts.createdAt),
    db
      .select({
        topic: articles.topic,
        state: articles.state,
        slug: articles.slug,
        error: articles.error,
      })
      .from(articles)
      .where(
        and(
          eq(articles.projectId, projectId),
          or(gte(articles.createdAt, since), gte(articles.finishedAt, since)),
        ),
      )
      .orderBy(articles.createdAt),
    db
      .select({
        bot: bots.handle,
        instruction: botRoutines.instruction,
        state: botRoutineRuns.state,
        answer: botRoutineRuns.result,
        error: botRoutineRuns.error,
      })
      .from(botRoutineRuns)
      .innerJoin(botRoutines, eq(botRoutines.id, botRoutineRuns.routineId))
      .innerJoin(bots, eq(bots.id, botRoutines.botId))
      .where(and(eq(bots.projectId, projectId), gte(botRoutineRuns.scheduledFor, since)))
      .orderBy(desc(botRoutineRuns.scheduledFor)),
  ])
  return {
    since: since.toISOString(),
    published: published.map((c) => ({
      channel: c.channel,
      bot: c.bot,
      text: firstLine(c.body),
      url: c.url,
    })),
    waiting: waiting.map((c) => ({ channel: c.channel, bot: c.bot, text: firstLine(c.body) })),
    problems: problems.map((c) => ({
      channel: c.channel,
      bot: c.bot,
      status: c.status,
      text: firstLine(c.body),
      error: c.error,
    })),
    articles: written,
    routines: runs.map((r) => ({ ...r, answer: r.answer?.slice(0, ANSWER_CHARS) ?? null })),
  }
}
