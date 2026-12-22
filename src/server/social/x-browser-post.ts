/**
 * X posts of a bot whose browser profile is signed in to an account the X API is not connected to.
 * These go out from the bot's Chrome: the first post from the compose box, the rest of the thread
 * as replies under it, at a person's typing pace. Cards of a connected account keep the API: the
 * first connection, or the bot's own account when it is connected beside it (`xOtherAccounts`).
 */
import { and, eq } from 'drizzle-orm'
import { chromium, type Page } from 'playwright-core'

import { splitThread } from '../../shared/limits'
import { BrowserBusyError, type BrowserService } from '../browser/service'
import { waitForBrowser, withBrowserTurn } from '../browser/turn'
import type { Database } from '../db'
import { bots } from '../db/schema'
import { PublishError, type Publisher } from '../queue/publish'
import { xOwnConnection, xPostingProfile } from './accounts'
import {
  browserReplier,
  checkWall,
  NoReplySentError,
  pause,
  typeLikeAPerson,
  XBlockedError,
  type BrowserReplier,
} from './x-reply'

/** Posts `text` as a new post on the Chrome at `endpoint` and returns its address. */
export type BrowserPoster = (input: { endpoint: string; text: string }) => Promise<{
  externalUrl: string
}>

export type XAccountPublisherDeps = {
  db: Database
  service: BrowserService | null
  /** The X API publisher, for cards of the account the API is connected to. */
  api: Publisher
  /** The user name the API posts as, or null when X is not connected. */
  apiAccount: () => Promise<string | null>
  /** The X accounts connected beside the first one; none when left out. */
  otherAccounts?: () => string[]
  /** The X API publisher of one of `otherAccounts`. */
  apiAs?: (account: string) => Publisher
  post?: BrowserPoster
  reply?: BrowserReplier
  /** The clock a busy Chrome's retry is set from. */
  now?: () => Date
}

const refused = (message: string, retryable = false) =>
  new PublishError(message, { created: false, retryable })

/** Picks the account an X card goes out from: the API's, or else the bot's own Chrome. */
export function xAccountPublisher(deps: XAccountPublisherDeps): Publisher {
  return async (card) => {
    if (!card.projectId || !card.agent) return deps.api(card)
    const [bot] = await deps.db
      .select({
        id: bots.id,
        browserProfile: bots.browserProfile,
        postsWithXConnection: bots.postsWithXConnection,
      })
      .from(bots)
      .where(and(eq(bots.projectId, card.projectId), eq(bots.handle, card.agent)))
    if (!bot) return deps.api(card)
    const others = deps.otherAccounts?.() ?? []
    const own = xOwnConnection(bot, others)
    if (own) {
      if (!deps.apiAs) throw refused(`@${own} is connected, but this publisher cannot post as it`)
      return deps.apiAs(own)(card)
    }
    let profile: string | null
    try {
      profile = await xPostingProfile(bot, deps.apiAccount, others)
    } catch (error) {
      throw refused(
        `Could not read which account the X API posts as, so nothing was sent: ${error instanceof Error ? error.message : String(error)}`,
        true,
      )
    }
    if (!profile) return deps.api(card)

    if (card.media.length) {
      throw refused(
        `@${card.agent} posts from its browser profile ${profile}, which sends text only; remove the images or videos and approve again`,
      )
    }
    if (!deps.service) {
      throw refused(
        `@${card.agent} posts from its browser profile ${profile}, and this instance has no browser for the bots`,
      )
    }
    if (!(await deps.service.signedIn(profile, 'x'))) {
      throw refused(
        `The X account in the browser profile ${profile} is signed out: sign in again on @${card.agent}'s Computer tab`,
      )
    }
    const out: string[] = []
    try {
      return await withBrowserTurn(deps.service, bot.id, profile, async (endpoint) => {
        try {
          const [first, ...rest] = splitThread(card.body)
          out.push(
            (await (deps.post ?? browserPoster)({ endpoint, text: first ?? '' })).externalUrl,
          )
          // Each later post answers the one before it, so the thread reads in order.
          for (const text of rest) {
            const { externalUrl } = await (deps.reply ?? browserReplier)({
              endpoint,
              postUrl: out.at(-1)!,
              text,
            })
            out.push(externalUrl)
          }
          return { externalUrl: out[0]! }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.error(
            JSON.stringify({
              event: 'x_browser_post_failed',
              cardId: card.id,
              profile,
              out,
              message,
            }),
          )
          const already = out.length ? `. Already out: ${out.join(', ')}` : ''
          if (error instanceof XBlockedError) {
            throw new PublishError(
              `X asked the account for a check (${message}); sign in on @${card.agent}'s Computer tab and clear it${already}`,
              { created: out.length ? 'unknown' : false, retryable: false },
            )
          }
          if (error instanceof NoReplySentError) {
            throw new PublishError(`The browser did not send the post: ${message}${already}`, {
              created: out.length ? 'unknown' : false,
              retryable: false,
            })
          }
          throw new PublishError(
            `The browser failed after pressing Post (${message}); check the account's posts before publishing again${already}`,
            { created: 'unknown' },
          )
        }
      })
    } catch (error) {
      if (error instanceof BrowserBusyError)
        throw waitForBrowser(error, (deps.now ?? (() => new Date()))())
      throw error
    }
  }
}

/** The first load of the day brings the whole X app down before the box takes a click. */
const COMPOSE_WAIT_MS = 45_000

/** Clicks into the compose box, or raises what the page showed in its place. */
export async function openComposeBox(page: Page, timeout = COMPOSE_WAIT_MS) {
  try {
    await page.locator('[data-testid="tweetTextarea_0"]').first().click({ timeout })
  } catch (error) {
    const text = await page
      .locator('body')
      .innerText({ timeout: 5_000 })
      .catch(() => '')
    const shown = text.replace(/\s+/g, ' ').trim().slice(0, 200)
    throw new NoReplySentError(
      `X gave no compose box to click in ${Math.round(timeout / 1000)} seconds; the page ${shown ? `showed "${shown}"` : 'was empty'}`,
      { cause: error },
    )
  }
}

/** Opens the compose box, types the post at a person's pace, presses Post and reads its address. */
export const browserPoster: BrowserPoster = async ({ endpoint, text }) => {
  const browser = await chromium.connectOverCDP(endpoint)
  try {
    const context = browser.contexts()[0] ?? (await browser.newContext())
    const page = await context.newPage()
    try {
      await page.goto('https://x.com/compose/post', {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      })
      await pause(page, 2_000, 5_000)
      await checkWall(page)
      await openComposeBox(page)
      await pause(page, 800, 2_000)
      await typeLikeAPerson(page, text)
      await pause(page, 1_500, 4_000)
      await checkWall(page)
      const send = page.locator('[data-testid="tweetButton"]').first()
      try {
        await send.waitFor({ timeout: 10_000 })
        if (await send.isDisabled()) throw new Error('the Post button stays disabled')
      } catch (error) {
        throw new NoReplySentError(
          `The Post button could not be pressed: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        )
      }
      await send.click()
      const view = page.locator('[data-testid="toast"] a[href*="/status/"]').first()
      await view.waitFor({ timeout: 20_000 })
      const href = await view.getAttribute('href')
      if (!href) throw new Error('the confirmation has no link to the post')
      return { externalUrl: new URL(href, 'https://x.com').toString() }
    } finally {
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
