import { defineCron } from 'loopzero/server/cron'

import { dispatchDueRoutines } from '../bots/routines'
import { getDb } from '../db'

/** Every minute, queues the bot routines whose schedule fired. Each run is unique per fire time. */
export default defineCron('dispatch-routines', {
  schedule: '* * * * *',
  async handler({ queue, scheduledAt }) {
    await dispatchDueRoutines(
      getDb(),
      (runId) => {
        queue.enqueue('run-routine', { runId }, { idempotencyKey: `run-routine:${runId}` })
      },
      scheduledAt,
    )
  },
})
