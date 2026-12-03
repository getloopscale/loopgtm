import { asc, desc, eq, sql } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import type { CrawlState, ProjectPagesView } from '../../../../shared/panel'
import { getDb, type Database } from '../../../db'
import { crawlRuns, pages, projects } from '../../../db/schema'
import { viewProject } from '../../../panel/policy'

export const PARAMS = z.object({ id: z.uuid() })

/**
 * A project's crawled pages, sorted by address, and its last crawl run. Undefined when there is no such
 * project. The page text is left out: the list needs a heading count, not the words.
 */
export async function projectPages(
  db: Database,
  projectId: string,
): Promise<ProjectPagesView | undefined> {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) return undefined

  const rows = await db
    .select({
      id: pages.id,
      url: pages.url,
      status: pages.status,
      title: pages.title,
      description: pages.description,
      headingCount: sql<number>`jsonb_array_length(${pages.headings})`.mapWith(Number),
      error: pages.error,
      lastCrawledAt: pages.lastCrawledAt,
    })
    .from(pages)
    .where(eq(pages.projectId, projectId))
    .orderBy(asc(pages.url))

  const [run] = await db
    .select()
    .from(crawlRuns)
    .where(eq(crawlRuns.projectId, projectId))
    .orderBy(desc(crawlRuns.startedAt))
    .limit(1)

  return {
    pages: rows.map((row) => ({ ...row, lastCrawledAt: row.lastCrawledAt.toISOString() })),
    lastRun: run
      ? {
          id: run.id,
          state: run.state as CrawlState,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
          error: run.error,
          pagesFound: run.pagesFound,
          pagesNew: run.pagesNew,
          pagesChanged: run.pagesChanged,
          pagesUnchanged: run.pagesUnchanged,
          pagesFailed: run.pagesFailed,
        }
      : null,
  }
}

export const GET = route()
  .policy(viewProject)
  .params(PARAMS)
  .handler(async ({ params }) => {
    const view = await projectPages(getDb(), params.id)
    return (
      view ??
      Response.json({ error: 'not_found', message: 'No project with this id' }, { status: 404 })
    )
  })
  .build()
