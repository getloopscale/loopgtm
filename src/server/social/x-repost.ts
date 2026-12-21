/**
 * Reposts on X, pressed by the Chrome of the bot that queued them, with the guards of replies
 * (`social/x-reply.ts`): only approved cards, a cap a day, spaced out, and a stop for a day once X
 * asks the account for a check. The owner asked for it on 2026-12-21 so the team's other X accounts
 * can repost a launch from the company account; a repost card can follow another card and wait for
 * the post it publishes.
 */
import { and, eq, gte } from 'drizzle-orm'
import { chromium } from 'playwright-core'

import { xStatus } from '../../shared/x-status'
import type { Database } from '../db'
import { drafts } from '../db/schema'
import type { Publisher } from '../queue/publish'
import { addDraft } from '../queue/store'
import { followedCard } from './x-follow'
import {
  NoReplySentError,
  checkWall,
  pause,
  runXBrowserAction,
  type XBrowserAction,
  type XReplyDeps,
} from './x-reply'

/** Reposts a project's bots may publish in a day. */
export const X_REPOSTS_PER_DAY = 4

const REPOST: XBrowserAction = {
  channel: 'x-repost',
  field: 'repostOf',
  perDay: X_REPOSTS_PER_DAY,
  noun: 'repost',
}

/** Presses Repost on the post at `postUrl`, on the Chrome at `endpoint`. */
export type BrowserReposter = (input: {
  endpoint: string
  postUrl: string
}) => Promise<{ externalUrl: string }>

export type XRepostDeps = Omit<XReplyDeps, 'reply'> & { repost?: BrowserReposter }

export function xRepostPublisher(deps: XRepostDeps): Publisher {
  return (card) =>
    runXBrowserAction(deps, card, REPOST, ({ endpoint, postUrl }) =>
      (deps.repost ?? browserReposter)({ endpoint, postUrl }),
    )
}

/** A repost a bot asked for that cannot go to the queue; the message says what to fix. */
export class XRepostError extends Error {
  override readonly name = 'XRepostError'
}

/**
 * Puts a repost in the approval queue, under the bot. The post is either an address on X or a card
 * of the same project whose post is not out yet (`afterCard`). Nothing is sent here.
 */
export async function queueXRepost(
  db: Database,
  input: {
    projectId: string
    agent: string
    postUrl?: string
    afterCard?: string
    rationale: string
  },
  now = new Date(),
) {
  const target = await repostTarget(db, input)
  const recent = await db
    .select({ payload: drafts.payload, status: drafts.status })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, input.projectId),
        eq(drafts.channel, 'x-repost'),
        eq(drafts.agent, input.agent),
        gte(drafts.createdAt, new Date(now.getTime() - 86_400_000)),
      ),
    )
  const live = recent.filter((r) => r.status !== 'skipped')
  if (live.some((r) => r.payload[target.field] === target.value)) {
    throw new XRepostError(`@${input.agent} already has a repost of ${target.label} in the queue`)
  }
  if (live.length >= X_REPOSTS_PER_DAY) {
    throw new XRepostError(
      `${X_REPOSTS_PER_DAY} reposts were queued in the last 24 hours, the most a day allows`,
    )
  }
  return addDraft(db, {
    projectId: input.projectId,
    agent: input.agent,
    channel: 'x-repost',
    title: `Repost ${target.label}`,
    body: `Repost ${target.label}`,
    payload: { [target.field]: target.value },
    rationale: input.rationale,
  })
}

async function repostTarget(
  db: Database,
  input: { projectId: string; postUrl?: string; afterCard?: string },
): Promise<{ field: 'repostOf' | 'afterCard'; value: string; label: string }> {
  if (input.postUrl && input.afterCard) {
    throw new XRepostError('Give the post address or the card it follows, not both')
  }
  if (input.postUrl) {
    const target = xStatus(input.postUrl)
    if (!target) {
      throw new XRepostError(
        `${input.postUrl} is not one post on X; give its address, as https://x.com/<account>/status/<id>`,
      )
    }
    return { field: 'repostOf', value: target.url, label: `@${target.user}'s post ${target.url}` }
  }
  if (input.afterCard) return followedCard(db, input.projectId, input.afterCard, XRepostError)
  throw new XRepostError('Give the post address or the card it follows')
}

/** Opens the post and presses Repost, then Repost in the menu; a post already reposted is left as it is. */
export const browserReposter: BrowserReposter = async ({ endpoint, postUrl }) => {
  const browser = await chromium.connectOverCDP(endpoint)
  try {
    const context = browser.contexts()[0] ?? (await browser.newContext())
    const page = await context.newPage()
    try {
      await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await pause(page, 2_000, 5_000)
      await checkWall(page)
      // On a reply's page the post it answers comes first, so the post is the one whose own
      // timestamp links to the address.
      const id = xStatus(postUrl)?.id
      if (!id) throw new NoReplySentError(`${postUrl} is not one post on X`)
      const post = page
        .locator('[data-testid="tweet"]')
        .filter({ has: page.locator(`a[href$="/status/${id}"] time`) })
        .first()
      try {
        await post.waitFor({ timeout: 30_000 })
      } catch (error) {
        throw new NoReplySentError(`${postUrl} shows no post; it may be deleted or private`, {
          cause: error,
        })
      }
      if ((await post.locator('[data-testid="unretweet"]').count()) > 0)
        return { externalUrl: postUrl }
      try {
        await post.locator('[data-testid="retweet"]').click({ timeout: 15_000 })
        await pause(page, 600, 1_500)
        await page.locator('[data-testid="retweetConfirm"]').click({ timeout: 10_000 })
      } catch (error) {
        throw new NoReplySentError(
          `Repost could not be pressed on ${postUrl}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        )
      }
      await post.locator('[data-testid="unretweet"]').waitFor({ timeout: 15_000 })
      return { externalUrl: postUrl }
    } finally {
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
