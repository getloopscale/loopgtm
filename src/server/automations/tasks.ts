import { eq } from 'drizzle-orm'
import { resolveWebSearchAdapter, screenedFetch } from 'loopzero-agents/tools'

import { generateBrand, modelDraft, queueBrandAfterDocuments } from '../brand/generate'
import { backendQueuePreview } from '../brand/tools'
import { crawlSite } from '../crawl/crawl'
import { finishRun, postgresPageStore, startRun } from '../crawl/pg-store'
import type { Database } from '../db'
import { jobBackend } from '../db/job-backend'
import { pages, projects } from '../db/schema'
import { generateMarkdown } from '../strategy/generate'
import { DOCUMENT_KINDS, type DocumentKind } from '../strategy/kinds'
import { markWriting, saveOutcome } from '../strategy/pg-documents'
import { collectStyles } from '../strategy/styles'
import { writeDocuments } from '../strategy/write-documents'
import { withTeamRules } from '../team/rules'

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
  const outcomes: { state: string }[] = []
  await writeDocuments({
    siteUrl: project.siteUrl,
    pages: crawled,
    kinds,
    search: { adapter: search.adapter, offReason: search.offReason },
    styles: () => collectStyles(project.siteUrl, (url) => screenedFetch(url, { signal })),
    generate: async (prompt) =>
      generateMarkdown(
        { ...prompt, system: await withTeamRules(db, project.id, prompt.system) },
        project.id,
        signal,
      ),
    language: project.language === 'pt-BR' ? 'pt-BR' : 'en',
    save: async (outcome) => {
      states.push(`${outcome.kind} ${outcome.state}`)
      outcomes.push(outcome)
      await saveOutcome(db, project.id, outcome)
    },
    beforeEach: () => extendLease(LEASE_PER_DOCUMENT_SECONDS),
  })
  // A project's first documents are the moment it gets a brand kit, when it has none yet.
  const brand = await queueBrandAfterDocuments(db, project.id, outcomes, (job) =>
    jobBackend().enqueue(job),
  )
  return `Documents: ${states.join(', ')}.${brand ? ' Brand kit generation queued.' : ''}`
}

/** The lease a brand generation asks for before each model call. */
const LEASE_PER_BRAND_CALL_SECONDS = 600

/** Generates the project's brand kit from its site: active when it had none, else proposed. */
export async function runGenerateBrand(
  projectId: string,
  { db, signal, extendLease }: TaskContext,
  author?: string,
) {
  const result = await generateBrand(db, projectId, {
    fetch: (url) => screenedFetch(url, { signal }),
    generate: modelDraft(projectId, signal),
    author,
    beforeModel: () => extendLease(LEASE_PER_BRAND_CALL_SECONDS),
    queuePreview: backendQueuePreview,
  })
  const notes = result.notes.length > 0 ? ` ${result.notes.join('; ')}.` : ''
  return `Brand kit version ${result.version} generated from the site, ${result.state}.${notes}`
}
