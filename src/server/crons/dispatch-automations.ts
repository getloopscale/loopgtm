import { defineCron } from 'loopzero/server/cron'

import { dispatchDue } from '../automations/store'
import { getDb } from '../db'

/** Every minute, queues the automations whose schedule fired. Each run is unique per fire time. */
export default defineCron('dispatch-automations', {
  schedule: '* * * * *',
  async handler({ queue, scheduledAt }) {
    await dispatchDue(
      getDb(),
      (runId) => {
        queue.enqueue('run-automation', { runId }, { idempotencyKey: `run-automation:${runId}` })
      },
      scheduledAt,
    )
  },
})
