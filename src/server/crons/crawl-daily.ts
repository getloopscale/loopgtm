import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { projects } from '../db/schema'

/**
 * Crawls every project once a day, so the pages other modules read are never more than a day old.
 * The idempotency key is the project and the day, so a tick that runs twice queues one crawl.
 */
export default defineCron('crawl-daily', {
  schedule: '17 4 * * *',
  async handler({ queue, scheduledAt }) {
    const day = scheduledAt.toISOString().slice(0, 10)
    for (const project of await getDb().select({ id: projects.id }).from(projects)) {
      queue.enqueue(
        'crawl-site',
        { projectId: project.id },
        { idempotencyKey: `crawl-site:${project.id}:${day}` },
      )
    }
  },
})
