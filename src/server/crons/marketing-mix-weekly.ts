import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { projects } from '../db/schema'

/** Each Monday, once the week before is complete: record it and refit the marketing mix model. */
export default defineCron('marketing-mix-weekly', {
  schedule: '13 6 * * 1',
  async handler({ queue, scheduledAt }) {
    const day = scheduledAt.toISOString().slice(0, 10)
    for (const project of await getDb().select({ id: projects.id }).from(projects)) {
      queue.enqueue(
        'fit-marketing-mix',
        { projectId: project.id },
        { idempotencyKey: `fit-marketing-mix:${project.id}:${day}` },
      )
    }
  },
})
