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

import { BrowserBusyError, type BrowserService } from '../browser/service'
import { waitForBrowser, withBrowserTurn } from '../browser/turn'
import type { Database } from '../db'
import { cardVideo } from '../../shared/card-media'
import { bots, projects } from '../db/schema'
import { PublishError, type Publisher } from '../queue/publish'
import { linkedinPostingProfile } from './accounts'
import { loadCardMedia, type MediaFile } from './card-media'

/** Posts `text` on the feed of the account signed in on the Chrome at `endpoint`. */
export type BrowserPoster = (input: {
  endpoint: string
  text: string
  /** The card's images, in order, or its one video; attached before Post is pressed. */
  files: MediaFile[]
  /** The company page to post on, by the id or name in its address; the profile when absent. */
  page?: string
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
  /** Reads a card's file; the library and the video studio by default. */
  load?: (url: string) => Promise<MediaFile>
  /** The clock a busy Chrome's retry is set from. */
  now?: () => Date
}

/** LinkedIn takes up to 20 images, or one video, on a post; never both. */
const MAX_IMAGES = 20
/** The most Playwright hands to a remote Chrome from memory. */
const MAX_FILE_BYTES = 50 * 1024 * 1024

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
    const [project] = await deps.db
      .select({ page: projects.linkedinPage })
      .from(projects)
      .where(eq(projects.id, card.projectId))
    const page = project?.page ?? undefined
    const profile = linkedinPostingProfile(bot?.profile)
    if (!bot || !profile) {
      // The connection posts as a person, so a company page chosen in Setup rules it out.
      if (page) {
        throw refused(
          `This project posts on its LinkedIn company page, and @${card.agent} has no LinkedIn browser profile to post there from; the personal profile connected in Setup is never used instead`,
        )
      }
      return deps.api(card)
    }

    if (!deps.service) {
      throw refused(
        `@${card.agent} posts from its browser profile ${profile}, and this instance has no browser for the bots`,
      )
    }
    const videoCount = card.media.filter((m) => cardVideo(m.url)).length
    if (videoCount > 1 || (videoCount === 1 && card.media.length > 1)) {
      throw refused(
        `A LinkedIn post takes one video alone or up to ${MAX_IMAGES} images; this card has ${videoCount} video(s) among ${card.media.length} files`,
      )
    }
    if (card.media.length > MAX_IMAGES) {
      throw refused(
        `A LinkedIn post takes at most ${MAX_IMAGES} images, this card has ${card.media.length}`,
      )
    }
    // Every file is read before Chrome starts, so a missing one leaves nothing on LinkedIn.
    const files: MediaFile[] = []
    for (const media of card.media) {
      let file: MediaFile
      try {
        file = await (deps.load ?? ((url: string) => loadCardMedia(deps.db, url)))(media.url)
      } catch (error) {
        throw refused(
          `Could not read ${media.url}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (file.buffer.byteLength > MAX_FILE_BYTES) {
        throw refused(
          `${file.name} has ${Math.ceil(file.buffer.byteLength / 1024 / 1024)} MB, and the browser carries files of up to 50 MB`,
        )
      }
      files.push(file)
    }
    if (!(await deps.service.signedIn(profile, 'linkedin'))) {
      throw refused(
        `The LinkedIn account in the browser profile ${profile} is signed out: sign in again on @${card.agent}'s Computer tab`,
      )
    }
    try {
      return await withBrowserTurn(deps.service, bot.id, profile, async (endpoint) => {
        try {
          return await (deps.post ?? browserPoster)({
            endpoint,
            text: card.title ? `${card.title}\n\n${card.body}` : card.body,
            files,
            ...(page ? { page } : {}),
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
        }
      })
    } catch (error) {
      if (error instanceof BrowserBusyError)
        throw waitForBrowser(error, (deps.now ?? (() => new Date()))())
      throw error
    }
  }
}

/** A pause of `min` to `max` milliseconds, so the clicks come at a person's pace. */
const pause = (page: Page, min: number, max: number) =>
  page.waitForTimeout(min + Math.random() * (max - min))

/**
 * Opens the composer: "Start a post" on the feed, or the same item of the Create menu on a company
 * page's admin view. LinkedIn has shown that item as a button, as a menu item and as a link.
 */
export async function openPostComposer(page: Page, onCompanyPage: boolean, timeout = 20_000) {
  if (onCompanyPage) {
    const create = /^(create|criar)$/i
    await page
      .getByRole('link', { name: create })
      .or(page.getByRole('button', { name: create }))
      .first()
      .click({ timeout })
    await pause(page, 600, 1_200)
  }
  const startPost = /start a post|começar (uma )?publicação|comece uma publicação/i
  await page
    .getByRole('button', { name: startPost })
    .or(page.getByRole('menuitem', { name: startPost }))
    .or(page.getByRole('link', { name: startPost }))
    .first()
    .click({ timeout })
}

/**
 * Opens the feed, or the company page's admin view when the post goes on a page, in a new tab,
 * starts a post, writes the text line by line, attaches the card's
 * files and presses Post once LinkedIn enables it, then
 * reads the address of the new post from the "View post" link LinkedIn shows. Writing a line as
 * inserted text, rather than key by key, keeps the hashtag and mention pickers closed.
 */
export const browserPoster: BrowserPoster = async ({
  endpoint,
  text,
  files,
  page: companyPage,
}) => {
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 15_000 })
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const page = await context.newPage()
  const post = page
    .locator('[role="dialog"]')
    .getByRole('button', { name: /^(post|publicar)$/i })
    .first()
  try {
    try {
      // A page is posted on from its admin view, where Create opens the same composer as the
      // feed's "Start a post"; an admin who lost the page's role lands elsewhere and stops here.
      const start = companyPage
        ? `https://www.linkedin.com/company/${companyPage}/admin/dashboard/`
        : 'https://www.linkedin.com/feed/'
      await page.goto(start, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await pause(page, 2_000, 4_000)
      const path = new URL(page.url()).pathname
      if (/\/(login|authwall|checkpoint|uas)/.test(path)) {
        throw new NothingPostedError(`LinkedIn asked to sign in at ${page.url()}`)
      }
      if (companyPage && !path.includes('/admin')) {
        throw new NothingPostedError(
          `The signed-in account is not an admin of the page ${companyPage} (landed on ${page.url()})`,
        )
      }
      await openPostComposer(page, companyPage !== undefined)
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
      if (files.length > 0) {
        // The media button opens the system file picker; Playwright answers it with the card's
        // files, then the media editor's Next (or Done) brings them back into the post.
        const chooser = page.waitForEvent('filechooser', { timeout: 20_000 })
        await page
          .locator('[role="dialog"]')
          .getByRole('button', {
            name: /add (a )?(media|photo|video)|adicionar (mídia|foto|vídeo)/i,
          })
          .first()
          .click({ timeout: 20_000 })
        await (
          await chooser
        ).setFiles(files.map((f) => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer })))
        await pause(page, 2_000, 4_000)
        await page
          .getByRole('button', { name: /^(next|avançar|done|concluído|concluir)$/i })
          .first()
          .click({ timeout: 120_000 })
      }
      await pause(page, 1_500, 3_000)
      // A video is still uploading while Post stays disabled; nothing is posted until it is pressed.
      await post.and(page.locator(':enabled')).waitFor({
        state: 'visible',
        timeout: files.some((f) => f.mimeType.startsWith('video/')) ? 600_000 : 30_000,
      })
    } catch (error) {
      if (error instanceof NothingPostedError) throw error
      throw new NothingPostedError(error instanceof Error ? error.message : String(error))
    }
    await post.click({ timeout: 15_000 })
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
