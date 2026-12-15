import { and, eq, notInArray, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { crawlRuns, pages } from '../db/schema'
import type { CrawlResult, PageStore, SavedPage } from './crawl'

/** Stores crawled pages in Postgres, one row per project and URL. */
export function postgresPageStore(db: Database): PageStore {
  return {
    async existingHashes(projectId) {
      const rows = await db
        .select({ url: pages.url, contentHash: pages.contentHash })
        .from(pages)
        .where(eq(pages.projectId, projectId))
      return new Map(rows.map((r) => [r.url, r.contentHash]))
    },

    async removeMissing(projectId, keep) {
      const removed = await db
        .delete(pages)
        .where(and(eq(pages.projectId, projectId), notInArray(pages.url, keep)))
        .returning({ url: pages.url })
      return removed.length
    },

    async savePages(projectId, saved) {
      await db.transaction(async (tx) => {
        for (const page of saved) await savePage(tx as unknown as Database, projectId, page)
      })
    },
  }
}

async function savePage(db: Database, projectId: string, page: SavedPage) {
  const now = new Date()
  if (page.change === 'unchanged') {
    await db
      .update(pages)
      .set({ lastCrawledAt: now, error: null })
      .where(and(eq(pages.projectId, projectId), eq(pages.url, page.url)))
    return
  }
  if (page.change === 'failed') {
    // A failed fetch says nothing about the page, so what it said before stays; only the error is new.
    await db
      .insert(pages)
      .values({
        projectId,
        url: page.url,
        status: null,
        error: page.error,
        contentHash: page.contentHash,
      })
      .onConflictDoUpdate({
        target: [pages.projectId, pages.url],
        set: { error: page.error, lastCrawledAt: now },
      })
    return
  }
  const values = {
    status: page.status,
    title: page.title,
    description: page.description,
    headings: page.headings,
    text: page.text,
    error: null,
    contentHash: page.contentHash,
    lastCrawledAt: now,
    changedAt: now,
  }
  await db
    .insert(pages)
    .values({ projectId, url: page.url, ...values })
    .onConflictDoUpdate({ target: [pages.projectId, pages.url], set: values })
}

/** Records a crawl run, so the interface can show when the site was last read and what changed. */
export async function startRun(db: Database, projectId: string): Promise<string> {
  const [row] = await db.insert(crawlRuns).values({ projectId }).returning({ id: crawlRuns.id })
  if (!row) throw new Error(`Could not record a crawl run for project ${projectId}`)
  return row.id
}

export async function finishRun(
  db: Database,
  runId: string,
  outcome: { state: 'done'; result: CrawlResult } | { state: 'failed'; error: string },
) {
  const counts =
    outcome.state === 'done'
      ? {
          pagesFound: outcome.result.found,
          pagesNew: outcome.result.new,
          pagesChanged: outcome.result.changed,
          pagesUnchanged: outcome.result.unchanged,
          pagesFailed: outcome.result.failed,
        }
      : {}
  await db
    .update(crawlRuns)
    .set({
      state: outcome.state,
      error: outcome.state === 'failed' ? outcome.error : null,
      finishedAt: sql`now()`,
      ...counts,
    })
    .where(eq(crawlRuns.id, runId))
}
