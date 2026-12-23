/**
 * Replies on other people's X posts, typed by the Chrome of the bot that wrote them. X's API stops
 * programmatic replies to posts that did not mention the account (since February 2026, as X's
 * docs say), so the owner chose the browser, knowing X may lock or suspend an account that looks
 * automated (decided 2026-12-11). The guardrails are his: only approved cards, at most four a day,
 * spaced out, at a person's typing pace, and a full stop for a day once X asks the account for a
 * check.
 */
import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm'
import { chromium, type Browser, type Page } from 'playwright-core'

import { profileSite } from '../../shared/browser-profile'
import { xStatus } from '../../shared/x-status'
import { BrowserBusyError, type BrowserService } from '../browser/service'
import { waitForBrowser, withBrowserTurn } from '../browser/turn'
import type { Database } from '../db'
import { bots, drafts } from '../db/schema'
import { PublishError, PublishLaterError, type Publisher } from '../queue/publish'
import { X_REPLIES_PER_DAY } from './drafts'

/** Types `text` as a reply under the post at `postUrl`, on the Chrome at `endpoint`. */
export type BrowserReplier = (input: {
  endpoint: string
  postUrl: string
  text: string
}) => Promise<{ externalUrl: string }>

/** Raised when X shows a captcha, a lock or a sign-in wall instead of the post. Nothing was sent. */
export class XBlockedError extends Error {
  override name = 'XBlockedError'
}

/** Raised by a replier that stopped before pressing Reply, so X has nothing from it. */
export class NoReplySentError extends Error {
  override name = 'NoReplySentError'
}

/** Replies of one project at least this far apart, plus a random wait, so they do not come in a burst. */
const MIN_GAP_MS = 12 * 60_000
const MAX_JITTER_MS = 6 * 60_000
const DAY_MS = 86_400_000
/** How a card failed because X asked for a check starts; later replies look for it. */
const BLOCKED = 'X asked the account for a check'

export type XReplyDeps = {
  db: Database
  service: BrowserService | null
  reply?: BrowserReplier
  now?: () => Date
  /** The random wait added to the gap, in milliseconds. */
  jitter?: () => number
}

const refused = (message: string, retryable = false) =>
  new PublishError(message, { created: false, retryable })

/** What a bot's browser does on someone's post on X, with the card's fields that name the post. */
export type XBrowserAction = {
  /** The queue channel of the cards. */
  channel: 'x-reply' | 'x-repost'
  /** The payload field that holds the post's address. */
  field: 'replyTo' | 'repostOf'
  /** At most this many go out in 24 hours. */
  perDay: number
  /** The noun in messages: "reply" or "repost". */
  noun: string
}

const REPLY: XBrowserAction = {
  channel: 'x-reply',
  field: 'replyTo',
  perDay: X_REPLIES_PER_DAY,
  noun: 'reply',
}

/** Channels whose check request from X pauses both, since they share the account. */
const BROWSER_CHANNELS = ['x-reply', 'x-repost']

/**
 * The post a card acts on: its address in the payload, or, with `afterCard`, the post another card
 * of the same project published. That card's post has no address until it goes out, so the card
 * waits for it; a card that was skipped or failed leaves nothing to act on.
 */
export async function cardTarget(
  db: Database,
  card: Parameters<Publisher>[0],
  action: XBrowserAction,
  now: Date,
): Promise<{ url: string }> {
  const given = card.payload?.[action.field]
  if (typeof given === 'string') {
    const target = xStatus(given)
    if (!target) throw refused(`${given} is not one post on X`)
    return target
  }
  const after = card.payload?.afterCard
  if (typeof after !== 'string') {
    throw refused(
      `The card does not say which post on X it ${action.noun === 'reply' ? 'replies to' : 'reposts'}`,
    )
  }
  const [parent] = await db
    .select({ status: drafts.status, externalUrl: drafts.externalUrl, channel: drafts.channel })
    .from(drafts)
    .where(and(eq(drafts.id, after), eq(drafts.projectId, card.projectId ?? '')))
  if (!parent) throw refused(`The card ${after} it follows is not in this project's queue`)
  if (parent.status === 'published') {
    const target = xStatus(parent.externalUrl ?? '')
    if (!target) {
      throw refused(
        `The card ${after} went out on ${parent.channel}${parent.externalUrl ? ` as ${parent.externalUrl}` : ''}, not as one post on X`,
      )
    }
    return target
  }
  if (parent.status === 'skipped' || parent.status === 'failed') {
    throw refused(
      `The card ${after} it follows was ${parent.status}, so there is no post to act on`,
    )
  }
  throw new PublishLaterError(
    `The card ${after} it follows has not gone out yet; this one waits for it`,
    new Date(now.getTime() + FOLLOW_WAIT_MS),
  )
}

/** How long a card that follows another waits before it looks again. */
const FOLLOW_WAIT_MS = 10 * 60_000

/**
 * Runs `act` from the Chrome of the bot that owns the card, after the guards both actions share:
 * the bot has an X browser profile, X did not ask the account for a check in the last day, the
 * day's cap and the gap since the last one hold, and the profile is signed in.
 */
export async function runXBrowserAction(
  deps: XReplyDeps,
  card: Parameters<Publisher>[0],
  action: XBrowserAction,
  act: (input: { endpoint: string; postUrl: string }) => Promise<{ externalUrl: string }>,
): Promise<{ externalUrl: string }> {
  const now = (deps.now ?? (() => new Date()))()
  if (!card.projectId || !card.agent)
    throw refused(`An X ${action.noun} needs the project and the bot that wrote it`)
  const [bot] = await deps.db
    .select({ id: bots.id, profile: bots.browserProfile })
    .from(bots)
    .where(and(eq(bots.projectId, card.projectId), eq(bots.handle, card.agent)))
  const profile = bot?.profile
  if (!bot || !profile || profileSite(profile) !== 'x') {
    throw refused(
      `@${card.agent} has no X browser profile, and ${action.noun}s go out only from a bot's browser`,
    )
  }
  const target = await cardTarget(deps.db, card, action, now)

  const dayAgo = new Date(now.getTime() - DAY_MS)
  const recent = await deps.db
    .select({ status: drafts.status, error: drafts.error })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, card.projectId),
        inArray(drafts.channel, BROWSER_CHANNELS),
        gte(drafts.createdAt, dayAgo),
      ),
    )
    .orderBy(desc(drafts.createdAt))
  const block = recent.find((r) => r.status === 'failed' && r.error?.startsWith(BLOCKED))
  if (block) {
    throw refused(
      `${action.noun.charAt(0).toUpperCase()}${action.noun.slice(1)}s are paused for a day because ${block.error?.charAt(0).toLowerCase()}${block.error?.slice(1)}`,
    )
  }
  const published = (
    await deps.db
      .select({ at: drafts.publishedAt })
      .from(drafts)
      .where(
        and(
          eq(drafts.projectId, card.projectId),
          eq(drafts.channel, action.channel),
          isNotNull(drafts.publishedAt),
          gte(drafts.publishedAt, dayAgo),
        ),
      )
      .orderBy(drafts.publishedAt)
  ).flatMap((r) => (r.at ? [r.at] : []))
  if (published.length >= action.perDay) {
    throw new PublishLaterError(
      `${action.perDay} ${action.noun}s went out in the last 24 hours; this one waits for the oldest to turn a day old`,
      new Date(published[0]!.getTime() + DAY_MS),
    )
  }
  const last = published.at(-1)
  if (last && now.getTime() - last.getTime() < MIN_GAP_MS) {
    const jitter = (deps.jitter ?? (() => Math.random() * MAX_JITTER_MS))()
    throw new PublishLaterError(
      `The last ${action.noun} went out a few minutes ago; this one waits so they do not come in a burst`,
      new Date(last.getTime() + MIN_GAP_MS + jitter),
    )
  }

  if (!deps.service) throw refused('This instance has no browser for the bots')
  if (!(await deps.service.signedIn(profile, 'x'))) {
    throw refused(
      `The X account in the browser profile ${profile} is signed out: sign in again on @${card.agent}'s Computer tab`,
    )
  }
  try {
    return await withBrowserTurn(deps.service, bot.id, profile, async (endpoint) => {
      try {
        return await act({ endpoint, postUrl: target.url })
      } catch (error) {
        throw actionFailure(error, card, profile, action)
      }
    })
  } catch (error) {
    if (error instanceof BrowserBusyError) throw waitForBrowser(error, now)
    throw error
  }
}

/** What a failed action on X means for the card: refused when nothing went out, else to check. */
function actionFailure(
  error: unknown,
  card: Parameters<Publisher>[0],
  profile: string,
  action: XBrowserAction,
): Error {
  const message = error instanceof Error ? error.message : String(error)
  console.error(
    JSON.stringify({
      event: `x_browser_${action.noun}_failed`,
      cardId: card.id,
      profile,
      message,
    }),
  )
  if (error instanceof XBlockedError) {
    return refused(`${BLOCKED} (${message}); sign in on @${card.agent}'s Computer tab and clear it`)
  }
  if (error instanceof NoReplySentError) return refused(`The browser sent nothing: ${message}`)
  return new PublishError(
    `The browser failed after acting on the post (${message}); check the account on X before publishing again`,
    { created: 'unknown' },
  )
}

export function xReplyPublisher(deps: XReplyDeps): Publisher {
  return (card) =>
    runXBrowserAction(deps, card, REPLY, ({ endpoint, postUrl }) =>
      (deps.reply ?? browserReplier)({ endpoint, postUrl, text: card.body }),
    )
}

/** Waits a person's beat, between `min` and `max` milliseconds. */
export const pause = (page: Page, min: number, max: number) =>
  page.waitForTimeout(min + Math.random() * (max - min))

const WALL = /\/(account\/access|i\/flow\/login|login)\b/
const WALL_TEXT =
  /unusual activity|account (is|has been) (temporarily )?locked|account is suspended|verify you are human|atividade incomum|conta (está|foi) (temporariamente )?bloqueada|conta (está|foi) suspensa/i

/** Raises XBlockedError when X shows anything but the post a person would see. */
export async function checkWall(page: Page) {
  if (WALL.test(new URL(page.url()).pathname)) {
    throw new XBlockedError(`X sent the browser to ${page.url()}`)
  }
  if ((await page.locator('iframe[src*="arkoselabs"], iframe[src*="captcha"]').count()) > 0) {
    throw new XBlockedError('X shows a captcha')
  }
  const text = await page
    .locator('body')
    .innerText({ timeout: 5_000 })
    .catch(() => '')
  const wall = WALL_TEXT.exec(text)
  if (wall) throw new XBlockedError(`X says "${wall[0]}"`)
}

/** Types `text` into the focused box at a person's pace, a line break as Shift+Enter. */
export async function typeLikeAPerson(page: Page, text: string) {
  const lines = text.split('\n')
  for (const [i, line] of lines.entries()) {
    if (line) await page.keyboard.type(line, { delay: 40 + Math.random() * 50 })
    if (i < lines.length - 1) await page.keyboard.press('Shift+Enter')
  }
}

/**
 * The post at `postUrl` on its own page. X serves two versions of that page: the one with test ids,
 * and, to some accounts since 2026-12-22, one without them. Both hold a post in an `article` that
 * links to its own address; on a reply's page the post it answers comes first, so the address says
 * which one it is.
 */
export function postOnPage(page: Page, postUrl: string) {
  const id = xStatus(postUrl)?.id
  if (!id) throw new NoReplySentError(`${postUrl} is not one post on X`)
  const own = ['', '/analytics', '/quotes']
    .map((rest) => `a[href$="/status/${id}${rest}"]`)
    .join(', ')
  return page
    .locator('article')
    .filter({ has: page.locator(own) })
    .first()
}

const REPLY_BOX = '[data-testid="tweetTextarea_0"], textarea[aria-label="Post your reply"]'

/**
 * Types the reply under the post on the open page, at a person's pace, presses Reply and reads the
 * new post's address. `NoReplySentError` means nothing was sent; any other error came after Reply
 * was pressed.
 */
export async function replyOnPage(
  page: Page,
  input: { postUrl: string; text: string; waitMs?: number },
): Promise<{ externalUrl: string }> {
  const { postUrl, text } = input
  const wait = input.waitMs ?? 30_000
  const post = postOnPage(page, postUrl)
  try {
    await post.waitFor({ timeout: wait })
  } catch (error) {
    throw new NoReplySentError(
      `${postUrl} did not show the post; it may be deleted or private, or X changed the page`,
      { cause: error },
    )
  }
  // The page without test ids opens its box in a dialog, from the post's own reply button, and may
  // draw a second box in the page behind it. Whatever is typed and pressed stays in the dialog.
  const dialog = page.getByRole('dialog').filter({ has: page.locator(REPLY_BOX) })
  const composer = async () => ((await dialog.count()) ? dialog.last() : page)
  try {
    const inPage = page.locator(REPLY_BOX).first()
    const open = post.getByRole('button', { name: /\bRepl(y|ies)\. Reply$/ }).first()
    await inPage
      .or(open)
      .first()
      .waitFor({ timeout: wait / 2 })
    if (!(await inPage.isVisible())) {
      await open.click({ timeout: wait / 2 })
      await dialog
        .or(inPage)
        .first()
        .waitFor({ timeout: wait / 2 })
    }
    await (
      await composer()
    )
      .locator(REPLY_BOX)
      .first()
      .click({ timeout: wait / 2 })
  } catch (error) {
    throw new NoReplySentError(`${postUrl} shows no reply box; replies may be limited`, {
      cause: error,
    })
  }
  await pause(page, 800, 2_000)
  await typeLikeAPerson(page, text)
  await pause(page, 1_500, 4_000)
  await checkWall(page)
  const oldSend = page.locator('[data-testid="tweetButtonInline"]')
  const send = (await oldSend.count())
    ? oldSend.first()
    : (await composer()).getByRole('button', { name: 'Reply', exact: true }).first()
  try {
    await send.waitFor({ timeout: 10_000 })
    if (await send.isDisabled()) throw new Error('the Reply button stays disabled')
  } catch (error) {
    throw new NoReplySentError(
      `The Reply button could not be pressed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  await send.click()
  // The confirmation links to the reply; without one, the reply itself shows up on the page. For a
  // moment X draws it with a link to the post it answers, so that address never counts.
  const own = `a[href*="/status/"]:not([href*="/status/${xStatus(postUrl)?.id}"])`
  const firstLine = text.split('\n')[0]!.slice(0, 80)
  const reply = page
    .locator(`[data-testid="toast"] ${own}`)
    .or(page.locator('article').filter({ hasText: firstLine }).locator(own))
    .first()
  let href: string | null
  try {
    await reply.waitFor({ state: 'attached', timeout: Math.min(wait, 20_000) })
    href = await reply.getAttribute('href')
  } catch (error) {
    throw new Error('Reply was pressed, and the page did not show the reply', { cause: error })
  }
  if (!href) throw new Error('Reply was pressed, and the page shows no address for the reply')
  return { externalUrl: new URL(href, 'https://x.com').toString() }
}

/**
 * A new tab, with every other one closed. The browser service brings back the tabs of the last
 * session, and pages of X left there by earlier runs kept the server too busy to answer a click.
 */
export async function onlyTab(browser: Browser): Promise<Page> {
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const left = context.pages()
  const page = await context.newPage()
  await Promise.all(left.map((tab) => tab.close()))
  return page
}

/** Opens the post in the bot's browser and replies to it. */
export const browserReplier: BrowserReplier = async ({ endpoint, postUrl, text }) => {
  const browser = await chromium.connectOverCDP(endpoint)
  try {
    const page = await onlyTab(browser)
    try {
      await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await pause(page, 2_000, 5_000)
      await checkWall(page)
      return await replyOnPage(page, { postUrl, text })
    } finally {
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
