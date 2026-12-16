import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { documents, drafts, pages, projects } from '../db/schema'
import type { DocumentKind } from '../strategy/kinds'

/** Longest page text the chat gets back from a search; enough to quote, not enough to flood. */
const SNIPPET_CHARS = 400

export async function listProjects(db: Database) {
  return db
    .select({
      id: projects.id,
      name: projects.name,
      siteUrl: projects.siteUrl,
      language: projects.language,
    })
    .from(projects)
    .orderBy(desc(projects.createdAt))
}

/** One strategy document, or a sentence saying why there is none. */
export async function readDocument(db: Database, projectId: string, kind: DocumentKind) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, kind)))
  if (!row) return `There is no ${kind} document yet. It can be written with start_task.`
  if (row.state !== 'ready')
    return `The ${kind} document is ${row.state}${row.error ? `: ${row.error}` : ''}.`
  return row.content
}

/** Crawled pages whose address, title, description or text mentions the query. */
export async function searchPages(db: Database, projectId: string, query: string, limit = 8) {
  const like = `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`
  const rows = await db
    .select({
      url: pages.url,
      title: pages.title,
      text: pages.text,
      position: sql<number>`position(lower(${query}) in lower(${pages.text}))`.mapWith(Number),
    })
    .from(pages)
    .where(
      and(
        eq(pages.projectId, projectId),
        or(
          ilike(pages.url, like),
          ilike(pages.title, like),
          ilike(pages.description, like),
          ilike(pages.text, like),
        ),
      ),
    )
    .limit(limit)
  return rows.map(({ url, title, text, position }) => {
    const start = Math.max(0, position - 1 - SNIPPET_CHARS / 2)
    return { url, title, snippet: text.slice(start, start + SNIPPET_CHARS) }
  })
}

/**
 * What waits for the owner in the approval queue, newest first, then what is already scheduled, by
 * when it goes out. A bot planning its week counts the scheduled posts, such as a launch.
 */
export async function pendingCards(db: Database, limit = 30) {
  return db
    .select({
      id: drafts.id,
      project: projects.name,
      agent: drafts.agent,
      channel: drafts.channel,
      status: drafts.status,
      scheduledFor: drafts.scheduledFor,
      body: drafts.body,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(inArray(drafts.status, ['draft', 'needs_check', 'scheduled']))
    .orderBy(sql`${drafts.status} = 'scheduled'`, asc(drafts.scheduledFor), desc(drafts.createdAt))
    .limit(limit)
}
