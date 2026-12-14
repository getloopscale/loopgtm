/**
 * LinkedIn posts from the Chrome of the bot that wrote them. A bot with a `linkedin-*` browser
 * profile posts as the account signed in there: a LoopScale partner's own LinkedIn while the
 * company page waits on LinkedIn's approval of the Community Management API (decided 2026-12-14).
 * Every other LinkedIn card goes through the API, as the member who connected it on Setup.
 *
 * A bot with such a profile never falls back to the API: that would post the card in someone
 * else's name. The card the owner approved is the only thing typed; nothing else is clicked.
 */
import { and, eq } from 'drizzle-orm'
import { chromium, type Page } from 'playwright-core'

import { profileSite } from '../../shared/browser-profile'
import { BrowserBusyError, type BrowserService } from '../browser/service'
import type { Database } from '../db'
import { bots } from '../db/schema'
import { PublishError, type Publisher } from '../queue/publish'

/** Posts `text` on the feed of the account signed in on the Chrome at `endpoint`. */
export type BrowserPoster = (input: {
  endpoint: string
  text: string
}) => Promise<{ externalUrl: string }>

/** Raised by a poster that stopped before pressing Post, so LinkedIn has nothing from it. */
export class NothingPostedError extends Error {
  override name = 'NothingPostedError'
}

export type AccountPublisherDeps = {
  db: Database
  service: BrowserService | null
  /** Posts as the member connected through the API. */
  api: Publisher
  post?: BrowserPoster
}

const refused = (message: string, retryable = false) =>
  new PublishError(message, { created: false, retryable })

/** Picks the account a LinkedIn card goes out from: the bot's Chrome, or else the API. */
export function linkedinAccountPublisher(deps: AccountPublisherDeps): Publisher {
  return async (card) => {
    if (!card.projectId || !card.agent) return deps.api(card)
    const [bot] = await deps.db
      .select({ id: bots.id, profile: bots.browserProfile })
      .from(bots)
      .where(and(eq(bots.projectId, card.projectId), eq(bots.handle, card.agent)))
    const profile = bot?.profile
    if (!bot || !profile || profileSite(profile) !== 'linkedin') return deps.api(card)

    if (!deps.service) {
      throw refused(
        `@${card.agent} posts from its browser profile ${profile}, and this instance has no browser for the bots`,
      )
    }
    if (card.media.length > 0) {
      throw refused(
        `@${card.agent} posts from its browser, which does not post images yet: remove the ${card.media.length} image(s) from the card`,
      )
    }
    if (!(await deps.service.signedIn(profile, 'linkedin'))) {
      throw refused(
        `The LinkedIn account in the browser profile ${profile} is signed out: sign in again on @${card.agent}'s Computer tab`,
      )
    }
    try {
      await deps.service.start(bot.id, 'agent', profile)
    } catch (error) {
      if (error instanceof BrowserBusyError) {
        throw refused(`The bots' Chrome is busy: ${error.message}`, true)
      }
      throw error
    }
    try {
      return await (deps.post ?? browserPoster)({
        endpoint: await deps.service.cdpEndpoint(),
        text: card.title ? `${card.title}\n\n${card.body}` : card.body,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(
        JSON.stringify({
          event: 'linkedin_browser_post_failed',
          cardId: card.id,
          profile,
          message,
        }),
      )
      if (error instanceof NothingPostedError)
        throw refused(`The browser posted nothing: ${message}`)
      throw new PublishError(
        `The browser failed after pressing Post (${message}); check the profile's posts before publishing again`,
        { created: 'unknown' },
      )
    } finally {
      await deps.service.stop()
    }
  }
}

/** A pause of `min` to `max` milliseconds, so the clicks come at a person's pace. */
const pause = (page: Page, min: number, max: number) =>
  page.waitForTimeout(min + Math.random() * (max - min))

/**
 * Opens the feed in a new tab, starts a post, writes the text line by line and presses Post, then
 * reads the address of the new post from the "View post" link LinkedIn shows. Writing a line as
 * inserted text, rather than key by key, keeps the hashtag and mention pickers closed.
 */
export const browserPoster: BrowserPoster = async ({ endpoint, text }) => {
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 15_000 })
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const page = await context.newPage()
  try {
    try {
      await page.goto('https://www.linkedin.com/feed/', {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      })
      await pause(page, 2_000, 4_000)
      if (/\/(login|authwall|checkpoint|uas)/.test(new URL(page.url()).pathname)) {
        throw new NothingPostedError(`LinkedIn asked to sign in at ${page.url()}`)
      }
      await page
        .getByRole('button', {
          name: /start a post|começar (uma )?publicação|comece uma publicação/i,
        })
        .first()
        .click({ timeout: 20_000 })
      const editor = page.locator('[role="dialog"] div[contenteditable="true"]').first()
      await editor.waitFor({ state: 'visible', timeout: 20_000 })
      await editor.click()
      await pause(page, 800, 1_600)
      const lines = text.split('\n')
      for (const [i, line] of lines.entries()) {
        if (line) await page.keyboard.insertText(line)
        if (i < lines.length - 1) await page.keyboard.press('Enter')
        await pause(page, 150, 400)
      }
      await pause(page, 1_500, 3_000)
    } catch (error) {
      if (error instanceof NothingPostedError) throw error
      throw new NothingPostedError(error instanceof Error ? error.message : String(error))
    }
    await page
      .locator('[role="dialog"]')
      .getByRole('button', { name: /^(post|publicar)$/i })
      .first()
      .click({ timeout: 15_000 })
    const view = page
      .locator('a[href*="/feed/update/"]')
      .filter({ hasText: /view post|ver publicação/i })
    await view.first().waitFor({ state: 'visible', timeout: 30_000 })
    const href = await view.first().getAttribute('href')
    if (!href) throw new Error('The "View post" link has no address')
    return { externalUrl: new URL(href, 'https://www.linkedin.com').toString() }
  } finally {
    await page.close().catch(() => undefined)
    await browser.close()
  }
}
