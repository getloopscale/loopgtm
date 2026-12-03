import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runCrawl } from '../automations/tasks'
import { getDb } from '../db'

/** Reads a project's sitemap and stores every page. Queued by the projects route, the chat and the daily cron. */
export default defineJob('crawl-site', {
  input: z.object({ projectId: z.uuid() }),
  async handler({ input, signal, extendLease }) {
    await runCrawl(input.projectId, { db: getDb(), signal, extendLease })
  },
})
