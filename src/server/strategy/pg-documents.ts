import { and, eq } from 'drizzle-orm'

import type { Database } from '../db'
import { documents, pages } from '../db/schema'
import type { DocumentKind } from './kinds'
import { staleSources } from './stale'
import type { DocumentOutcome } from './write-documents'

/** Marks the documents about to be written, so the interface shows them as in progress. */
export async function markWriting(db: Database, projectId: string, kinds: readonly DocumentKind[]) {
  for (const kind of kinds) {
    await db
      .insert(documents)
      .values({ projectId, kind, state: 'writing' })
      .onConflictDoUpdate({
        target: [documents.projectId, documents.kind],
        set: { state: 'writing', error: null },
      })
  }
}

/** Saves one outcome. A failed or blocked run keeps the content written before it. */
export async function saveOutcome(db: Database, projectId: string, outcome: DocumentOutcome) {
  const where = and(eq(documents.projectId, projectId), eq(documents.kind, outcome.kind))
  if (outcome.state !== 'ready') {
    await db.update(documents).set({ state: outcome.state, error: outcome.error }).where(where)
    return
  }
  await db
    .update(documents)
    .set({
      state: 'ready',
      error: null,
      content: outcome.content,
      sources: outcome.sources,
      sourceHashes: outcome.sourceHashes,
      model: outcome.model,
      costUsd: String(outcome.cost),
      generatedAt: new Date(),
      editedAt: null,
    })
    .where(where)
}

/** A project's documents, each with the cited pages that changed since it was written. */
export async function listDocuments(db: Database, projectId: string) {
  const [rows, current] = await Promise.all([
    db.select().from(documents).where(eq(documents.projectId, projectId)),
    db
      .select({ url: pages.url, hash: pages.contentHash })
      .from(pages)
      .where(eq(pages.projectId, projectId)),
  ])
  const hashes = new Map(current.map((p) => [p.url, p.hash]))
  return rows.map((row) => ({
    ...row,
    changedSources: row.state === 'ready' ? staleSources(row.sourceHashes, hashes) : [],
  }))
}

/** The owner's edit. The citations it keeps still point at the same pages, so staleness still works. */
export async function editDocument(
  db: Database,
  projectId: string,
  kind: DocumentKind,
  content: string,
) {
  const [row] = await db
    .update(documents)
    .set({ content, editedAt: new Date() })
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, kind)))
    .returning()
  return row
}
