import { eq } from 'drizzle-orm'
import { resolveWebSearchAdapter, screenedFetch } from 'loopzero-agents/tools'
import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { pages, projects } from '../db/schema'
import { generateMarkdown } from '../strategy/generate'
import { DOCUMENT_KINDS, type DocumentKind } from '../strategy/kinds'
import { markWriting, saveOutcome } from '../strategy/pg-documents'
import { collectStyles } from '../strategy/styles'
import { writeDocuments } from '../strategy/write-documents'

const KINDS = DOCUMENT_KINDS.map((k) => k.kind) as [DocumentKind, ...DocumentKind[]]
/** One document takes about two minutes on the subscription (2026-12-03); this covers a slow one. */
const LEASE_PER_DOCUMENT_SECONDS = 600

/** Writes a project's strategy documents from its crawl. Queued by the documents route. */
export default defineJob('write-documents', {
  input: z.object({ projectId: z.uuid(), kinds: z.array(z.enum(KINDS)).min(1).optional() }),
  async handler({ input, signal, extendLease }) {
    const db = getDb()
    const [project] = await db.select().from(projects).where(eq(projects.id, input.projectId))
    if (!project) throw new Error(`write-documents: project ${input.projectId} does not exist`)
    const kinds = input.kinds ?? KINDS
    await markWriting(db, project.id, kinds)
    const crawled = await db.select().from(pages).where(eq(pages.projectId, project.id))
    const search = resolveWebSearchAdapter(process.env)
    await writeDocuments({
      siteUrl: project.siteUrl,
      pages: crawled,
      kinds,
      search: { adapter: search.adapter, offReason: search.offReason },
      styles: () => collectStyles(project.siteUrl, (url) => screenedFetch(url, { signal })),
      generate: (prompt) => generateMarkdown(prompt, signal),
      save: (outcome) => saveOutcome(db, project.id, outcome),
      beforeEach: () => extendLease(LEASE_PER_DOCUMENT_SECONDS),
    })
  },
})
