/**
 * The metrics of the posts LoopGTM published, read back from the platform once a day (module 14). X
 * through its API here; the posts of a LinkedIn company page from the bot's browser, in
 * `linkedin-metrics.ts`, since LinkedIn's API keeps those numbers for approved apps.
 */
import { and, desc, eq, gte, inArray } from 'drizzle-orm'
import { readStoredOAuth } from 'loopzero-agents/auth'

import type { Database } from '../db'
import { drafts, postMetrics } from '../db/schema'

import { xAccessToken, xConnected, xOtherAccounts, xStoreOf } from './x'
import { ownPosts } from './x-posts'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Posts are measured for this long after they go out. */
const MEASURED_DAYS = 30
/** Pages of 100 posts read from the account per run. */
const PAGES = 5

const STATUS_ID = /^https:\/\/x\.com\/i\/status\/(\d+)$/

type Counts = Omit<typeof postMetrics.$inferInsert, 'draftId' | 'day' | 'readAt'>

/** X's public metrics as columns. X's docs name the repost count both ways, so both are read. */
export function countsOf(metrics: Record<string, number> | undefined): Counts {
  const n = (...keys: string[]) => {
    for (const key of keys) if (typeof metrics?.[key] === 'number') return metrics[key]
    return null
  }
  return {
    impressions: n('impression_count'),
    likes: n('like_count'),
    replies: n('reply_count'),
    reposts: n('repost_count', 'retweet_count'),
    quotes: n('quote_count'),
    bookmarks: n('bookmark_count'),
  }
}

/** Reads today's metrics of every X post published in the last 30 days, for every project. */
export async function readXMetrics(
  db: Database,
  deps: { env?: NodeJS.ProcessEnv; fetch?: Fetch; now?: Date } = {},
): Promise<string> {
  const env = deps.env ?? process.env
  const fetch = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? new Date()
  // The first connection, then each account connected beside it, such as a bot's own.
  const accounts = [...(xConnected(env) ? [undefined] : []), ...xOtherAccounts(env)]
  if (!accounts.length) return 'X is not connected, so no metric was read.'
  const cards = (
    await db
      .select({ id: drafts.id, url: drafts.externalUrl, publishedAt: drafts.publishedAt })
      .from(drafts)
      .where(
        and(
          eq(drafts.channel, 'x'),
          eq(drafts.status, 'published'),
          gte(drafts.publishedAt, new Date(now.getTime() - MEASURED_DAYS * 86_400_000)),
        ),
      )
  ).flatMap((card) => {
    const postId = STATUS_ID.exec(card.url ?? '')?.[1]
    return postId && card.publishedAt ? [{ ...card, postId, publishedAt: card.publishedAt }] : []
  })
  if (!cards.length) return 'No X post was published in the last 30 days.'
  const first = Math.min(...cards.map((c) => c.publishedAt.getTime()))
  const byId = new Map<string, Awaited<ReturnType<typeof ownPosts>>[number]>()
  for (const account of accounts) {
    const accountId = readStoredOAuth(xStoreOf(account), env)?.account_id
    if (!accountId) {
      throw new Error(
        `The stored X account ${account ? `@${account} ` : ''}has no id: connect it again on the Setup page`,
      )
    }
    const token = await xAccessToken({ env, fetch, now: () => now.getTime(), account })
    const posts = await ownPosts({
      token,
      accountId,
      // A minute early, so the post published at that very second is inside the window.
      from: new Date(first - 60_000),
      fields: ['public_metrics'],
      fetch,
      pages: PAGES,
    })
    for (const post of posts) byId.set(post.id, post)
  }
  const day = now.toISOString().slice(0, 10)
  const found = cards.filter((c) => byId.has(c.postId))
  for (const card of found) {
    const counts = countsOf(byId.get(card.postId)!.public_metrics)
    await db
      .insert(postMetrics)
      .values({ draftId: card.id, day, ...counts, readAt: now })
      .onConflictDoUpdate({
        target: [postMetrics.draftId, postMetrics.day],
        set: { ...counts, readAt: now },
      })
  }
  const missing = cards.length - found.length
  return [
    `Read the metrics of ${found.length} of ${cards.length} X ${cards.length === 1 ? 'post' : 'posts'} of the last 30 days`,
    missing
      ? `; ${missing} ${missing === 1 ? 'is' : 'are'} no longer on ${accounts.length === 1 ? 'the account' : 'any connected account'}.`
      : '.',
  ].join('')
}

export type PostWithMetrics = {
  draftId: string
  channel: string
  body: string
  url: string
  publishedAt: string
  day: string
  impressions: number | null
  /** Likes, replies, reposts, quotes and bookmarks added up; null when X sent none of them. */
  engagements: number | null
  /** Followers the LinkedIn page gained from the post; null on X. */
  followers: number | null
}

/** A project's measured posts of the last 30 days with their latest day, most engaging first. */
export async function postsWithMetrics(
  db: Database,
  projectId: string,
  now = new Date(),
): Promise<PostWithMetrics[]> {
  const recent = await db
    .select({ id: drafts.id })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.status, 'published'),
        gte(drafts.publishedAt, new Date(now.getTime() - MEASURED_DAYS * 86_400_000)),
      ),
    )
  if (!recent.length) return []
  const rows = await db
    .selectDistinctOn([postMetrics.draftId], {
      draftId: postMetrics.draftId,
      day: postMetrics.day,
      impressions: postMetrics.impressions,
      likes: postMetrics.likes,
      replies: postMetrics.replies,
      reposts: postMetrics.reposts,
      quotes: postMetrics.quotes,
      bookmarks: postMetrics.bookmarks,
      followers: postMetrics.followers,
      channel: drafts.channel,
      body: drafts.body,
      url: drafts.externalUrl,
      publishedAt: drafts.publishedAt,
    })
    .from(postMetrics)
    .innerJoin(drafts, eq(drafts.id, postMetrics.draftId))
    .where(
      inArray(
        postMetrics.draftId,
        recent.map((r) => r.id),
      ),
    )
    .orderBy(postMetrics.draftId, desc(postMetrics.day))
  return rows
    .map((row) => {
      const counts = [row.likes, row.replies, row.reposts, row.quotes, row.bookmarks]
      const known = counts.filter((c): c is number => c !== null)
      return {
        draftId: row.draftId,
        channel: row.channel,
        body: row.body,
        url: row.url ?? '',
        publishedAt: row.publishedAt?.toISOString() ?? '',
        day: row.day,
        impressions: row.impressions,
        engagements: known.length ? known.reduce((a, b) => a + b, 0) : null,
        followers: row.followers,
      }
    })
    .sort((a, b) => (b.engagements ?? -1) - (a.engagements ?? -1))
}
