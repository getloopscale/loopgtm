import { eq } from 'drizzle-orm'
import { screenedFetch } from 'loopzero-agents/tools'
import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { crawlSite } from '../crawl/crawl'
import { finishRun, postgresPageStore, startRun } from '../crawl/pg-store'
import { getDb } from '../db'
import { projects } from '../db/schema'

/** Reads a project's sitemap and stores every page. Queued by the projects route and the daily cron. */
export default defineJob('crawl-site', {
  input: z.object({ projectId: z.uuid() }),
  async handler({ input, signal, extendLease }) {
    const db = getDb()
    const [project] = await db.select().from(projects).where(eq(projects.id, input.projectId))
    if (!project) throw new Error(`crawl-site: project ${input.projectId} does not exist`)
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
    } catch (err) {
      await finishRun(db, runId, {
        state: 'failed',
        error: err instanceof Error ? err.message : String(err),
      })
      throw err
    }
  },
})
