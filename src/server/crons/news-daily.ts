import { and, eq } from 'drizzle-orm'
import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { documents } from '../db/schema'

/**
 * Reads the news sources of every project with a content strategy once a day, early, so the X and
 * LinkedIn agents see the day's stories when they write.
 */
export default defineCron('news-daily', {
  schedule: '17 5 * * *',
  async handler({ queue, scheduledAt }) {
    const day = scheduledAt.toISOString().slice(0, 10)
    const ready = await getDb()
      .select({ projectId: documents.projectId })
      .from(documents)
      .where(and(eq(documents.kind, 'content-strategy'), eq(documents.state, 'ready')))
    for (const { projectId } of ready) {
      queue.enqueue('read-news', { projectId }, { idempotencyKey: `read-news:${projectId}:${day}` })
    }
  },
})
