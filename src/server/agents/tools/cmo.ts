import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { latestAudit } from '../../audit/run'
import { listProjects, pendingCards, readDocument, searchPages } from '../../cmo/knowledge'
import { getDb } from '../../db'
import { jobBackend } from '../../db/job-backend'
import { DOCUMENT_KINDS, type DocumentKind } from '../../strategy/kinds'

const KINDS = DOCUMENT_KINDS.map((k) => k.kind) as [DocumentKind, ...DocumentKind[]]
const projectId = z.uuid().describe('The project id, from list_projects.')

export const listProjectsTool = tool('list_projects')
  .describe('List the sites LoopGTM works on, with their ids.')
  .input(z.object({}))
  .execute(async () => JSON.stringify(await listProjects(getDb())))
  .build()

export const readDocumentTool = tool('read_document')
  .describe(
    'Read one strategy document of a project: product, marketing-strategy, competitors, brand-voice, content-strategy or design-guide. Its citations link the pages they came from.',
  )
  .input(z.object({ projectId, kind: z.enum(KINDS) }))
  .execute(async ({ projectId, kind }) => readDocument(getDb(), projectId, kind))
  .build()

export const searchPagesTool = tool('search_pages')
  .describe(
    "Search the project's crawled pages for words, and get each match's address and a quote.",
  )
  .input(z.object({ projectId, query: z.string().min(2).max(200) }))
  .execute(async ({ projectId, query }) =>
    JSON.stringify(await searchPages(getDb(), projectId, query)),
  )
  .build()

export const latestAuditTool = tool('latest_audit')
  .describe(
    "Read the project's latest SEO audit: each finding with its page and suggested fix, and the PageSpeed scores.",
  )
  .input(z.object({ projectId }))
  .execute(async ({ projectId }) => {
    const audit = await latestAudit(getDb(), projectId)
    if (!audit) return 'There is no audit yet. It can be started with start_task.'
    return JSON.stringify({
      run: audit.run,
      findings: audit.findings.map(({ pageUrl, kind, detail, fix }) => ({
        pageUrl,
        kind,
        detail,
        fix,
      })),
      speed: audit.speed,
    })
  })
  .build()

export const pendingCardsTool = tool('pending_cards')
  .describe('List the cards in the approval queue that wait for the owner.')
  .input(z.object({}))
  .execute(async () => JSON.stringify(await pendingCards(getDb())))
  .build()

/** The tasks the chat can start. Each one is a job, so it runs after the answer and survives a restart. */
export const startTaskTool = tool('start_task')
  .describe(
    "Start an agent's task: crawl a project's site again, audit its SEO and speed, or write its strategy documents (all six, or the kinds named).",
  )
  .input(
    z.object({
      projectId,
      task: z.enum(['crawl', 'write-documents', 'seo-audit']),
      kinds: z.array(z.enum(KINDS)).min(1).optional(),
    }),
  )
  .execute(async ({ projectId, task, kinds }) => {
    const { jobId } =
      task === 'crawl'
        ? await jobBackend().enqueue({ name: 'crawl-site', input: { projectId } })
        : task === 'seo-audit'
          ? await jobBackend().enqueue({ name: 'audit-site', input: { projectId } })
          : await jobBackend().enqueue({ name: 'write-documents', input: { projectId, kinds } })
    return `Started ${task} (job ${jobId}). It runs in the background; the result shows in the panel.`
  })
  .build()

export const CMO_TOOLS = [
  listProjectsTool,
  readDocumentTool,
  searchPagesTool,
  latestAuditTool,
  pendingCardsTool,
  startTaskTool,
]
