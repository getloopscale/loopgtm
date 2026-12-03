import { desc, eq } from 'drizzle-orm'
import { screenedFetch } from 'loopzero-agents/tools'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { auditFindings, auditRuns, pageSpeedResults, projects } from '../db/schema'
import { sitemapPages } from '../crawl/crawl'
import { auditSite } from './audit'
import { pageSpeed } from './pagespeed'

/** A PageSpeed run takes 10 to 40 seconds; the lease is extended before each page. */
const LEASE_PER_PAGE_SECONDS = 120

/**
 * Audits a project's site and, when a PageSpeed key is set, scores each page. Speed scores are kept
 * apart from the findings, so a missing key or an exhausted quota never hides the audit.
 */
export async function runAudit(
  projectId: string,
  { db, signal, extendLease }: TaskContext,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  const [run] = await db.insert(auditRuns).values({ projectId }).returning()
  try {
    const fetch = async (url: string) => {
      await extendLease()
      return screenedFetch(url, { signal })
    }
    const result = await auditSite({ siteUrl: project.siteUrl, fetch })
    if (result.findings.length > 0) {
      await db.insert(auditFindings).values(result.findings.map((f) => ({ ...f, runId: run!.id })))
    }
    const key = env.PAGESPEED_API_KEY
    let speedNote: string | null = null
    if (!key) {
      speedNote = 'Speed scores need PAGESPEED_API_KEY; see docs/ACCOUNTS.md.'
    } else {
      for (const url of await sitemapPages(project.siteUrl, fetch)) {
        await extendLease(LEASE_PER_PAGE_SECONDS)
        try {
          const scores = await pageSpeed(url, {
            key,
            fetch: (u) => globalThis.fetch(u, { signal }),
          })
          await db.insert(pageSpeedResults).values({ runId: run!.id, url, ...scores })
        } catch (error) {
          await db.insert(pageSpeedResults).values({
            runId: run!.id,
            url,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
    await db
      .update(auditRuns)
      .set({
        state: 'done',
        pages: result.pages,
        linksChecked: result.linksChecked,
        linksSkipped: result.linksSkipped,
        linksUnverified: result.linksUnverified,
        speedNote,
        finishedAt: new Date(),
      })
      .where(eq(auditRuns.id, run!.id))
    return `Audited ${result.pages} pages and ${result.linksChecked} links: ${result.findings.length} findings.${speedNote ? ` ${speedNote}` : ''}`
  } catch (error) {
    await db
      .update(auditRuns)
      .set({
        state: 'failed',
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date(),
      })
      .where(eq(auditRuns.id, run!.id))
    throw error
  }
}

/** The project's latest audit with its findings and speed scores, or null before the first one. */
export async function latestAudit(db: Database, projectId: string) {
  const [run] = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.projectId, projectId))
    .orderBy(desc(auditRuns.startedAt))
    .limit(1)
  if (!run) return null
  const [findings, speed] = await Promise.all([
    db.select().from(auditFindings).where(eq(auditFindings.runId, run.id)),
    db.select().from(pageSpeedResults).where(eq(pageSpeedResults.runId, run.id)),
  ])
  return { run, findings, speed }
}
