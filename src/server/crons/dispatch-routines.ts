import { defineCron } from 'loopzero/server/cron'

import { dispatchDueRoutines } from '../bots/routines'
import { getDb } from '../db'
import { jobBackend } from '../db/job-backend'
import { queueRoutineRun } from '../bots/queue-routine-run'

/**
 * Every minute, queues the bot routines whose schedule fired. Each run is unique per fire time, and
 * its job is stored in the same transaction as the run.
 */
export default defineCron('dispatch-routines', {
  schedule: '* * * * *',
  async handler({ scheduledAt }) {
    await dispatchDueRoutines(getDb(), queueRoutineRun(jobBackend()), scheduledAt)
  },
})
