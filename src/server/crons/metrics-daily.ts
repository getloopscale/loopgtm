import { defineCron } from 'loopzero/server/cron'

/**
 * Reads the metrics of the recent published posts and of the followed GitHub repositories once a
 * day, before the agents write.
 */
export default defineCron('metrics-daily', {
  schedule: '9 5 * * *',
  async handler({ queue, scheduledAt }) {
    const day = scheduledAt.toISOString().slice(0, 10)
    queue.enqueue('read-metrics', { day }, { idempotencyKey: `read-metrics:${day}` })
    queue.enqueue('read-github', { day }, { idempotencyKey: `read-github:${day}` })
  },
})
