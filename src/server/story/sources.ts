import { and, eq, inArray } from 'drizzle-orm'

import type { Database } from '../db'
import { documents, pages } from '../db/schema'

const KINDS = ['product', 'marketing-strategy', 'content-strategy', 'brand-voice']
const PAGE_CHARS = 12_000

/**
 * What a post a bot wrote on its own is checked against: the project's documents, and the page of
 * the site its proof or its link names, when the crawl has it.
 */
export async function storySources(
  db: Database,
  projectId: string,
  named: readonly string[],
): Promise<string> {
  const docs = await db
    .select({ kind: documents.kind, content: documents.content })
    .from(documents)
    .where(
      and(
        eq(documents.projectId, projectId),
        eq(documents.state, 'ready'),
        inArray(documents.kind, KINDS),
      ),
    )
  const urls = named.flatMap((text) => text.match(/https?:\/\/[^\s)"'<>]+/g) ?? [])
  const spellings = urls.flatMap((u) => {
    const bare = u.replace(/[.,;]+$/, '').replace(/\/$/, '')
    return [bare, `${bare}/`]
  })
  const read = spellings.length
    ? await db
        .select({ url: pages.url, title: pages.title, text: pages.text })
        .from(pages)
        .where(and(eq(pages.projectId, projectId), inArray(pages.url, spellings)))
    : []
  const found = new Set(read.map((p) => p.url.replace(/\/$/, '')))
  const unread = [...new Set(spellings.map((u) => u.replace(/\/$/, '')))].filter(
    (u) => !found.has(u),
  )
  return [
    ...read.map((p) => `### Page ${p.url}: ${p.title ?? ''}\n${p.text.slice(0, PAGE_CHARS)}`),
    ...docs.map((d) => `### Document: ${d.kind}\n${d.content ?? ''}`),
    ...(unread.length
      ? [
          `### Addresses named that the crawl of the site has not read\n${unread.join('\n')}\nYou cannot look these up: do not fail the proof only because it cites one of them, but a number that contradicts another source still fails.`,
        ]
      : []),
  ].join('\n\n')
}
