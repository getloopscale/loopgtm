import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { projects } from '../db/schema'

/** Reads the Google position of every tracked keyword once a day, after the daily crawl. */
export default defineCron('rank-daily', {
  schedule: '41 5 * * *',
  async handler({ queue, scheduledAt }) {
    const day = scheduledAt.toISOString().slice(0, 10)
    for (const project of await getDb().select({ id: projects.id }).from(projects)) {
      queue.enqueue(
        'track-ranks',
        { projectId: project.id },
        { idempotencyKey: `track-ranks:${project.id}:${day}` },
      )
    }
  },
})
