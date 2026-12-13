/**
 * Films a signed-in app for the video agent, in the bots' Chrome (ops/browser), where the owner
 * signed in once in login mode. The tour only reads: it opens the start page and pages linked from
 * it on the same app, scrolls and captures them. It never clicks, types or submits, so nothing in
 * the app changes; typing and taps in the video are drawn over the capture.
 *
 * The capture runs here, not in the render service: that one loads public pages in a Chrome of its
 * own, and it must never reach a Chrome that holds someone's sign-in.
 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { chromium, type CDPSession, type Page } from 'playwright-core'

import {
  MAX_ELEMENTS,
  PHONE,
  collectPage,
  flattenPage,
  toShot,
  type CollectedShot,
} from '../../../ops/renderer/collect.mjs'
import { BrowserBusyError, type BrowserService } from '../browser/service'

/**
 * Who holds the bots' Chrome while a video films it: the browser service gives Chrome to one
 * holder at a time, named by a uuid, and a video belongs to no bot.
 */
export const VIDEO_BROWSER_HOLDER = '00000000-0000-4000-8000-000000000001'

/** The app showed its sign-in page: the profile's session ended or was never made. */
export class AppSignedOutError extends Error {
  override name = 'AppSignedOutError'
}

/** The app's screens carry a label that says their data is not real, which a video never shows. */
export class DeniedLabelError extends Error {
  override name = 'DeniedLabelError'
}

/**
 * Words on a screen that say its data is made up. A video shows real screens only, so a capture
 * with one of these is left out (Paulo's rule for every demo video, 2026-12-13). Whole phrases: an
 * example address in a form is fine.
 */
const DENIED = [
  'sample data',
  'demo data',
  'example data',
  'test data',
  'dummy data',
  'made-up data',
  'fake data',
  'dados de exemplo',
  'dados fictícios',
  'dados de demonstração',
]

/** The first label in the text that says its data is not real, or null. */
export function deniedPhrase(text: string): string | null {
  const lower = text.toLowerCase()
  return DENIED.find((phrase) => lower.includes(phrase)) ?? null
}

/**
 * A link whose request alone may change something: sign out, delete, pay, leave a list, or a file
 * download. Opening a page is a GET, and plenty of apps sign out on one.
 */
const UNSAFE =
  /log-?out|sign-?out|signout|logout|session\/end|delete|remove|destroy|billing|checkout|pay|unsubscribe|revoke|disconnect|\.(csv|pdf|zip|xlsx?)(\?|$)/i

/** Whether two addresses are the same app: same scheme, and hosts equal once a leading www. goes. */
export function sameApp(a: string, b: string): boolean {
  const [x, y] = [new URL(a), new URL(b)]
  const host = (u: URL) => u.host.replace(/^www\./, '')
  return x.protocol === y.protocol && host(x) === host(y)
}

/** The pages a tour opens after the start page: same app, one each, in the order they link. */
export function tourPages(
  links: { href: string; text: string }[],
  appUrl: string,
  max: number,
): string[] {
  const start = new URL(appUrl)
  const seen = new Set([start.pathname + start.search])
  const pages: string[] = []
  for (const { href, text } of links) {
    if (pages.length >= max) break
    let url: URL
    try {
      url = new URL(href)
    } catch {
      continue
    }
    if (url.origin !== start.origin) continue
    if (UNSAFE.test(url.pathname + url.search) || UNSAFE.test(text)) continue
    const key = url.pathname + url.search
    if (seen.has(key)) continue
    seen.add(key)
    url.hash = ''
    pages.push(url.href)
  }
  return pages
}

export type AppCaptureOptions = {
  service: BrowserService
  /** The shared browser profile the owner signed in to the app with. */
  profile: string
  appUrl: string
  /** Where the capture files go: the video's folder. */
  dir: string
  /** Pages after the start page, at most. */
  pages: number
  /** Phone screens per page, at most. */
  screens: number
  connect?: (endpoint: string) => Promise<{ page: Page; close: () => Promise<void> }>
}

async function connectNewTab(endpoint: string) {
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 15_000 })
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const page = await context.newPage()
  return {
    page,
    // The tab is the tour's own; the Chrome stays for whoever holds it next.
    close: async () => {
      await page.close().catch(() => undefined)
      await browser.close()
    },
  }
}

/** One page as one tall capture, with what the camera can frame and where it links. */
async function capturePage(
  page: Page,
  cdp: CDPSession,
  url: string,
  ref: string,
  dir: string,
  screens: number,
) {
  await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 })
  if (!sameApp(url, page.url())) {
    throw new AppSignedOutError(
      `${url} sent the browser to ${new URL(page.url()).origin}, which looks like a sign-in: sign in to the app again in the browser's login mode`,
    )
  }
  for (let i = 1; i < screens; i++) {
    await page.evaluate((top) => window.scrollTo(0, top), i * PHONE.height)
    await page.waitForTimeout(700)
  }
  const height = await page.evaluate(flattenPage, { max: screens * PHONE.height })
  await page.waitForTimeout(500)
  const found = await page.evaluate(collectPage, { max: MAX_ELEMENTS, bottom: height })
  if (found.signIn) {
    throw new AppSignedOutError(
      `${url} shows a password field, so the browser profile is signed out of the app: sign in again in the browser's login mode`,
    )
  }
  const file = `app-${ref.toLowerCase()}.png`
  const shot = toShot(found, { ref, file, height })
  if (shot) {
    // Through the session that set the phone's 3x: another session captures at 1x.
    const { data } = (await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: PHONE.width, height, scale: 1 },
      captureBeyondViewport: true,
    })) as { data: string }
    await writeFile(join(dir, file), Buffer.from(data, 'base64'))
  }
  return { shot, links: found.links, landed: page.url() }
}

/**
 * Captures the app's start page and up to `pages` pages it links to, as shots A1, A2... A page
 * with a label that says its data is not real is left out; if that leaves none, the video fails.
 */
export async function captureApp(options: AppCaptureOptions): Promise<CollectedShot[]> {
  const { service, profile, appUrl, dir, pages, screens } = options
  const current = await service.current()
  if (current.state === 'on' && current.botId !== VIDEO_BROWSER_HOLDER) {
    throw new BrowserBusyError(current.botId)
  }
  await service.start(VIDEO_BROWSER_HOLDER, 'agent', profile)
  const { page, close } = await (options.connect ?? connectNewTab)(await service.cdpEndpoint())
  try {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: PHONE.width,
      height: PHONE.height,
      deviceScaleFactor: PHONE.deviceScaleFactor,
      mobile: true,
    })
    // Reduced motion stops rotating text and reveal effects, so the capture shows the app at rest.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const first = await capturePage(page, cdp, appUrl, 'A1', dir, screens)
    // Links are followed from where the browser landed, after a redirect such as one to www.
    const urls = tourPages(first.links, first.landed, pages)
    const shots = [first.shot]
    for (const [i, url] of urls.entries()) {
      shots.push((await capturePage(page, cdp, url, `A${i + 2}`, dir, screens)).shot)
    }
    const captured = shots.filter((s): s is CollectedShot => s !== null)
    const shown = captured.filter((s) => deniedPhrase(s.text) === null)
    if (captured.length > 0 && shown.length === 0) {
      throw new DeniedLabelError(
        `Every screen of ${appUrl} says its data is not real ("${deniedPhrase(captured[0]!.text)}"), and a video only shows real screens`,
      )
    }
    return shown
  } finally {
    await close()
    await service.stop()
  }
}
