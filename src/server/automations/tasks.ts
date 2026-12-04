import { eq } from 'drizzle-orm'
import { resolveWebSearchAdapter, screenedFetch } from 'loopzero-agents/tools'

import { crawlSite } from '../crawl/crawl'
import { finishRun, postgresPageStore, startRun } from '../crawl/pg-store'
import type { Database } from '../db'
import { pages, projects } from '../db/schema'
import { generateMarkdown } from '../strategy/generate'
import { DOCUMENT_KINDS, type DocumentKind } from '../strategy/kinds'
import { markWriting, saveOutcome } from '../strategy/pg-documents'
import { collectStyles } from '../strategy/styles'
import { writeDocuments } from '../strategy/write-documents'

/** What a running task may use from its job. */
export type TaskContext = {
  db: Database
  signal: AbortSignal
  extendLease: (seconds?: number) => Promise<void>
}

/** One agent task on one project; the returned sentence is the run's result in the interface. */
export type AgentTask = (projectId: string, ctx: TaskContext) => Promise<string>

/** One document takes about two minutes on the subscription (2026-12-03); this covers a slow one. */
const LEASE_PER_DOCUMENT_SECONDS = 600

async function projectOf(db: Database, projectId: string) {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  return project
}

/** Reads the project's sitemap and stores every page. */
export async function runCrawl(projectId: string, { db, signal, extendLease }: TaskContext) {
  const project = await projectOf(db, projectId)
  const runId = await startRun(db, project.id)
  try {
    const result = await crawlSite({
      projectId: project.id,
      siteUrl: project.siteUrl,
      fetch: async (url) => {
        // A large site takes longer than one lease; every page fetched is progress.
        await extendLease()
        return screenedFetch(url, { signal })
      },
      store: postgresPageStore(db),
    })
    await finishRun(db, runId, { state: 'done', result })
    return `Crawled ${result.found} pages: ${result.new} new, ${result.changed} changed, ${result.failed} failed.`
  } catch (err) {
    await finishRun(db, runId, {
      state: 'failed',
      error: err instanceof Error ? err.message : String(err),
    })
    throw err
  }
}

const ALL_KINDS = DOCUMENT_KINDS.map((k) => k.kind)

/** Writes the project's strategy documents, all of them or the kinds named, from its crawl. */
export async function runWriteDocuments(
  projectId: string,
  { db, signal, extendLease }: TaskContext,
  kinds: DocumentKind[] = ALL_KINDS,
) {
  const project = await projectOf(db, projectId)
  await markWriting(db, project.id, kinds)
  const crawled = await db.select().from(pages).where(eq(pages.projectId, project.id))
  const search = resolveWebSearchAdapter(process.env)
  const states: string[] = []
  await writeDocuments({
    siteUrl: project.siteUrl,
    pages: crawled,
    kinds,
    search: { adapter: search.adapter, offReason: search.offReason },
    styles: () => collectStyles(project.siteUrl, (url) => screenedFetch(url, { signal })),
    generate: (prompt) => generateMarkdown(prompt, project.id, signal),
    language: project.language === 'pt-BR' ? 'pt-BR' : 'en',
    save: async (outcome) => {
      states.push(`${outcome.kind} ${outcome.state}`)
      await saveOutcome(db, project.id, outcome)
    },
    beforeEach: () => extendLease(LEASE_PER_DOCUMENT_SECONDS),
  })
  return `Documents: ${states.join(', ')}.`
}
