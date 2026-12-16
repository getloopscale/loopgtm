/**
 * The first comment of a LinkedIn post: the link the post points to, which the owner keeps out of
 * the body (decided 2026-12-10). LinkedIn's API refuses comments to an app with only
 * `w_member_social` (403 on partnerApiSocialActions.CREATE, checked in production on 2026-12-14),
 * so the bot that wrote the post comments from its own Chrome, signed in to the owner's account, at
 * a person's pace. The comment is part of the card the owner approved; nothing else is clicked.
 * When the bot cannot, the owner gets the text and the post to comment by hand.
 */
import { and, eq, sql } from 'drizzle-orm'
import { chromium, type Page } from 'playwright-core'

import { profileSite } from '../../shared/browser-profile'
import type { BrowserService } from '../browser/service'
import type { Database } from '../db'
import { bots, drafts, projects } from '../db/schema'
import { tagLinks } from '../queue/utm'

/** Posts `text` as a comment on the post; `already` when the post had it before. */
export type Commenter = (input: {
  endpoint: string
  postUrl: string
  text: string
}) => Promise<'posted' | 'already'>

export type FirstCommentDeps = {
  service: BrowserService | null
  comment?: Commenter
  /** Tells the owner, in Slack, what to do by hand. */
  notify: (text: string) => Promise<void>
}

export type FirstCommentOutcome = 'posted' | 'done before' | 'sent to the owner' | 'no comment'

export class FirstCommentError extends Error {
  override name = 'FirstCommentError'
}

export async function postFirstComment(
  db: Database,
  draftId: string,
  deps: FirstCommentDeps,
): Promise<FirstCommentOutcome> {
  const [card] = await db.select().from(drafts).where(eq(drafts.id, draftId))
  if (!card) throw new FirstCommentError(`Card ${draftId} no longer exists`)
  const written = card.payload?.comment
  if (card.channel !== 'linkedin' || typeof written !== 'string') return 'no comment'
  // Tagged as the post's own links are (queue/utm.ts), so a sign up from the comment counts under LinkedIn.
  const [project] = await db
    .select({ siteUrl: projects.siteUrl })
    .from(projects)
    .where(eq(projects.id, card.projectId))
  const text = project
    ? tagLinks(written, { site: project.siteUrl, channel: card.channel, cardId: card.id })
    : written
  if (card.payload?.commentPostedAt) return 'done before'
  if (!card.externalUrl) {
    throw new FirstCommentError(`LinkedIn card ${draftId} has no post address to comment on`)
  }
  const postUrl = card.externalUrl
  const byHand = async (why: string) => {
    await deps.notify(
      `${why}, so I did not post the first comment. Paste it as the first comment yourself: ${text}\nThe post: ${postUrl}`,
    )
    return 'sent to the owner' as const
  }

  const [bot] = await db
    .select({ id: bots.id, profile: bots.browserProfile })
    .from(bots)
    .where(and(eq(bots.projectId, card.projectId), eq(bots.handle, card.agent)))
  if (!deps.service) return byHand('This instance has no browser for the bots')
  if (!bot?.profile || profileSite(bot.profile) !== 'linkedin') {
    return byHand(
      `@${card.agent} has no LinkedIn browser profile (name one such as linkedin-yourname on its Computer tab and sign in there)`,
    )
  }
  if (!(await deps.service.signedIn(bot.profile, 'linkedin'))) {
    return byHand(`The LinkedIn account in the browser profile ${bot.profile} is signed out`)
  }

  // A busy Chrome is thrown to the job, which tries again later; nothing was typed yet.
  await deps.service.start(bot.id, 'agent', bot.profile)
  let result: 'posted' | 'already'
  try {
    result = await (deps.comment ?? browserCommenter)({
      endpoint: await deps.service.cdpEndpoint(),
      postUrl,
      text,
    })
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'linkedin_first_comment_failed',
        draftId,
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    return byHand(
      `The browser failed (${error instanceof Error ? error.message : String(error)}). Check the post first: the comment may be there`,
    )
  } finally {
    await deps.service.stop()
  }
  await db
    .update(drafts)
    .set({
      payload: sql`${drafts.payload} || jsonb_build_object('commentPostedAt', ${new Date().toISOString()}::text)`,
    })
    .where(eq(drafts.id, draftId))
  return result === 'posted' ? 'posted' : 'done before'
}

/** A pause of `min` to `max` milliseconds, so the clicks and keys come at a person's pace. */
const pause = (page: Page, min: number, max: number) =>
  page.waitForTimeout(min + Math.random() * (max - min))

/** Where the comment shows once posted: LinkedIn may shorten the link, never its host. */
const shown = (text: string) => {
  try {
    return new URL(text).host
  } catch {
    return text.slice(0, 40)
  }
}

/**
 * Opens the post in a new tab of the bot's Chrome and comments on it: the comment box, the text
 * typed key by key, the submit button, then the comment found under the post. It touches nothing
 * else on the page.
 */
export const browserCommenter: Commenter = async ({ endpoint, postUrl, text }) => {
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 15_000 })
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const page = await context.newPage()
  try {
    await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await pause(page, 2_000, 4_000)
    if (/\/(login|authwall|checkpoint)/.test(new URL(page.url()).pathname)) {
      throw new FirstCommentError(`LinkedIn asked to sign in at ${page.url()}`)
    }
    const comments = page.locator('.comments-comment-item, article.comments-comment-entity')
    if ((await comments.filter({ hasText: shown(text) }).count()) > 0) return 'already'
    const box = page
      .locator(
        '.comments-comment-box div[contenteditable="true"], .comments-comment-texteditor div[contenteditable="true"]',
      )
      .first()
    if (!(await box.isVisible().catch(() => false))) {
      await page
        .getByRole('button', { name: /^(comment|comentar)$/i })
        .first()
        .click()
      await pause(page, 800, 1_600)
    }
    await box.waitFor({ state: 'visible', timeout: 15_000 })
    await box.click()
    await box.pressSequentially(text, { delay: 60 + Math.random() * 60 })
    await pause(page, 800, 1_500)
    await page
      .locator(
        'button.comments-comment-box__submit-button, button.comments-comment-box__submit-button--cr',
      )
      .first()
      .click()
    await comments
      .filter({ hasText: shown(text) })
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
    return 'posted'
  } finally {
    await page.close().catch(() => undefined)
    await browser.close()
  }
}
