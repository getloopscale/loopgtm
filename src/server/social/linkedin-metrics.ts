/**
 * The metrics of the posts on a project's LinkedIn company page, read from the page's Analytics >
 * Posts table in the Chrome of the bot that posts there. LinkedIn gives these numbers through its
 * API only to apps granted the Community Management API, which LoopScale cannot ask for yet
 * (decided 2026-12-14), so the bot's browser reads what an admin of the page sees.
 */
import { and, eq, gte, isNotNull, like } from 'drizzle-orm'
import { chromium, type Page } from 'playwright-core'

import { BrowserBusyError, type BrowserService } from '../browser/service'
import type { Database } from '../db'
import { bots, drafts, postMetrics, projects } from '../db/schema'

/** The table as the page shows it: the header cells and, for each post, its cells and links. */
export type UpdatesTable = {
  header: string[]
  rows: { cells: string[]; links: string[] }[]
}

/** Reads the posts table of the company page `page` on the Chrome at `endpoint`. */
export type UpdatesScraper = (input: { endpoint: string; page: string }) => Promise<UpdatesTable>

export type PagePost = {
  /** The opening of the post, as the table cuts it. */
  title: string
  /** The numeric ids of the post in the table's links (activity and ugcPost). */
  ids: string[]
  impressions: number | null
  clicks: number | null
  reactions: number | null
  comments: number | null
  reposts: number | null
  /** Followers the page gained from the post. */
  followers: number | null
}

/** Raised when the page shows something other than the posts table this module reads. */
export class LinkedinMetricsError extends Error {
  override name = 'LinkedinMetricsError'
}

/** Posts are measured for this long after they go out, as on X. */
const MEASURED_DAYS = 30

/** Each column read, by the start of its header in English or Portuguese. */
const COLUMNS = {
  impressions: /^(impressions|impressões)/i,
  clicks: /^(clicks|cliques)/i,
  reactions: /^(reactions|reações)/i,
  comments: /^(comments|comentários)/i,
  reposts: /^(reposts|shares|compartilhamentos)/i,
  followers: /^(follows|followers|seguidores)/i,
} as const

/** A count as the table writes it: "1.046" or "1,046" is 1046, and "-" is no number. */
function count(text: string | undefined): number | null {
  const digits = (text ?? '').replace(/[^\d]/g, '')
  return digits ? Number(digits) : null
}

const URN_ID = /urn(?::|%3A)li(?::|%3A)(?:activity|ugcPost|share)(?::|%3A)(\d+)/gi

function idsIn(text: string): string[] {
  return [...text.matchAll(URN_ID)].map((m) => m[1]!)
}

/** The posts of the table, with their counts. */
export function readUpdatesTable(table: UpdatesTable): PagePost[] {
  const column = (key: keyof typeof COLUMNS) =>
    table.header.findIndex((h) => COLUMNS[key].test(h.trim()))
  const at = {
    impressions: column('impressions'),
    clicks: column('clicks'),
    reactions: column('reactions'),
    comments: column('comments'),
    reposts: column('reposts'),
    followers: column('followers'),
  }
  if (at.impressions < 0) {
    throw new LinkedinMetricsError(
      `The posts table has no Impressions column; its headers are: ${table.header.join(' | ')}`,
    )
  }
  const cell = (cells: string[], i: number) => (i < 0 ? null : count(cells[i]))
  return table.rows.map((row) => ({
    title: (row.cells[0] ?? '').trim(),
    ids: [...new Set(row.links.flatMap(idsIn))],
    impressions: cell(row.cells, at.impressions),
    clicks: cell(row.cells, at.clicks),
    reactions: cell(row.cells, at.reactions),
    comments: cell(row.cells, at.comments),
    reposts: cell(row.cells, at.reposts),
    followers: cell(row.cells, at.followers),
  }))
}

const words = (text: string) =>
  text
    .replace(/[….]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/**
 * Pairs each card with its post: by an id in the card's address, or else by the post's opening,
 * which the table cuts from the text. A card two posts could be is left out rather than guessed.
 */
export function matchPosts(
  cards: { id: string; url: string; body: string }[],
  posts: PagePost[],
): { cardId: string; post: PagePost }[] {
  return cards.flatMap((card) => {
    const ids = idsIn(card.url)
    const byId = posts.filter((p) => p.ids.some((id) => ids.includes(id)))
    if (byId.length === 1) return [{ cardId: card.id, post: byId[0]! }]
    const body = words(card.body)
    const byText = posts.filter((p) => {
      const title = words(p.title)
      return title.length >= 20 && body.startsWith(title)
    })
    return byText.length === 1 ? [{ cardId: card.id, post: byText[0]! }] : []
  })
}

export type PageMetricsDeps = {
  service: BrowserService | null
  scrape?: UpdatesScraper
  now?: Date
  /** Reads only this project; every project with a page by default. */
  projectId?: string
}

/** Reads today's metrics of the posts each project published on its LinkedIn page in 30 days. */
export async function readLinkedinPageMetrics(
  db: Database,
  deps: PageMetricsDeps,
): Promise<string> {
  const now = deps.now ?? new Date()
  const pages = await db
    .select({ id: projects.id, page: projects.linkedinPage })
    .from(projects)
    .where(
      deps.projectId
        ? and(eq(projects.id, deps.projectId), isNotNull(projects.linkedinPage))
        : isNotNull(projects.linkedinPage),
    )
  if (!pages.length) return 'No project has a LinkedIn page.'
  const lines: string[] = []
  for (const project of pages) {
    lines.push(`${project.page}: ${await readPage(db, deps, now, project.id, project.page!)}`)
  }
  return lines.join('\n')
}

async function readPage(
  db: Database,
  deps: PageMetricsDeps,
  now: Date,
  projectId: string,
  page: string,
): Promise<string> {
  const cards = (
    await db
      .select({ id: drafts.id, url: drafts.externalUrl, body: drafts.body })
      .from(drafts)
      .where(
        and(
          eq(drafts.projectId, projectId),
          eq(drafts.channel, 'linkedin'),
          eq(drafts.status, 'published'),
          gte(drafts.publishedAt, new Date(now.getTime() - MEASURED_DAYS * 86_400_000)),
        ),
      )
  ).map((c) => ({ ...c, url: c.url ?? '' }))
  if (!cards.length) return 'no LinkedIn post was published in the last 30 days.'
  const [bot] = await db
    .select({ id: bots.id, handle: bots.handle, profile: bots.browserProfile })
    .from(bots)
    .where(and(eq(bots.projectId, projectId), like(bots.browserProfile, 'linkedin-%')))
    .limit(1)
  if (!bot?.profile) return 'no bot has a LinkedIn browser profile to read the page with.'
  if (!deps.service) return 'this instance has no browser for the bots.'
  if (!(await deps.service.signedIn(bot.profile, 'linkedin'))) {
    return `the LinkedIn account in the browser profile ${bot.profile} is signed out: sign in again on @${bot.handle}'s Computer tab.`
  }
  try {
    await deps.service.start(bot.id, 'agent', bot.profile)
  } catch (error) {
    if (error instanceof BrowserBusyError)
      return `the bots' Chrome is busy (${error.message}); the next run reads it.`
    throw error
  }
  let table: UpdatesTable
  try {
    table = await (deps.scrape ?? scrapeUpdates)({
      endpoint: await deps.service.cdpEndpoint(),
      page,
    })
  } finally {
    await deps.service.stop()
  }
  const matched = matchPosts(cards, readUpdatesTable(table))
  const day = now.toISOString().slice(0, 10)
  for (const { cardId, post } of matched) {
    const counts = {
      impressions: post.impressions,
      clicks: post.clicks,
      likes: post.reactions,
      replies: post.comments,
      reposts: post.reposts,
      followers: post.followers,
    }
    await db
      .insert(postMetrics)
      .values({ draftId: cardId, day, ...counts, readAt: now })
      .onConflictDoUpdate({
        target: [postMetrics.draftId, postMetrics.day],
        set: { ...counts, readAt: now },
      })
  }
  const missing = cards.length - matched.length
  return [
    `read the metrics of ${matched.length} of ${cards.length} LinkedIn ${cards.length === 1 ? 'post' : 'posts'} of the last 30 days`,
    missing ? `; ${missing} ${missing === 1 ? 'is' : 'are'} not on the page's posts table.` : '.',
  ].join('')
}

/** Opens the page's Analytics > Posts tab and reads its table. */
/** Reads the posts table of the page; runs inside the browser, so it uses nothing of the server. */
export function tableInPage(): UpdatesTable {
  // No named function inside: tsx keeps function names by wrapping them in a __name call, and
  // the page has no __name. The cell texts are read inline for that reason.
  const table = document.querySelector('main table')!
  const header = [...table.querySelectorAll('tr:first-child th, thead th')].map((el) =>
    (el instanceof HTMLElement ? el.innerText : (el.textContent ?? '')).replace(/\s+/g, ' ').trim(),
  )
  const rows = [...table.querySelectorAll('tbody tr')].map((tr) => ({
    cells: [...tr.querySelectorAll('td, th')].map((el) =>
      (el instanceof HTMLElement ? el.innerText : (el.textContent ?? ''))
        .replace(/\s+/g, ' ')
        .trim(),
    ),
    links: [...tr.querySelectorAll('a')].map((a) => a.href),
  }))
  return { header, rows }
}

/**
 * Scrolls the analytics page until its posts table is there. LinkedIn adds the table only once its
 * place scrolls into view, below the highlights and the chart, so waiting without scrolling never
 * sees it (seen on 2026-12-16). Throws Playwright's TimeoutError when it does not come in time.
 */
export async function revealPostsTable(tab: Page, timeoutMs: number): Promise<void> {
  const rows = tab.locator('main table tr')
  const deadline = Date.now() + timeoutMs
  while ((await rows.count()) === 0) {
    const left = deadline - Date.now()
    if (left <= 0) break
    await tab.mouse.wheel(0, 1200)
    await rows
      .first()
      .waitFor({ timeout: Math.min(1_500, left) })
      .catch((error: unknown) => {
        if (!(error instanceof Error && error.name === 'TimeoutError')) throw error
      })
  }
  await rows.first().waitFor({ timeout: Math.max(1, deadline - Date.now()) })
}

export const scrapeUpdates: UpdatesScraper = async ({ endpoint, page }) => {
  const browser = await chromium.connectOverCDP(endpoint)
  try {
    const context = browser.contexts()[0] ?? (await browser.newContext())
    const tab = await context.newPage()
    try {
      const address = `https://www.linkedin.com/company/${page}/admin/analytics/updates/`
      await tab.goto(address, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      try {
        await revealPostsTable(tab, 30_000)
      } catch (error) {
        throw new LinkedinMetricsError(
          `${tab.url()} shows no posts table: is the account signed in there an admin of the page?`,
          { cause: error },
        )
      }
      return await tab.evaluate(tableInPage)
    } finally {
      await tab.close()
    }
  } finally {
    await browser.close()
  }
}
