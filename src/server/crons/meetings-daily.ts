import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { expireWaitingCards } from '../meetings/actions'
import { packDeps } from '../meetings/pack/sources'
import { failStalledMeetings } from '../meetings/start'
import { trackTargets } from '../meetings/tracking'

/**
 * Once a day: fails the meetings that stopped moving, skips the action cards that waited a week,
 * and reads the number of every started action again, judging those past their deadline. Each step
 * runs even when one before it failed; the first failure is thrown once all have run.
 */
export default defineCron('meetings-daily', {
  schedule: '0 7 * * *',
  async handler({ scheduledAt }) {
    const db = getDb()
    const now = scheduledAt
    const steps = await Promise.allSettled([
      failStalledMeetings(db, now),
      expireWaitingCards(db, now),
      trackTargets(db, { now, deps: packDeps }),
    ])
    const [stalled, expired, tracked] = steps
    console.log(
      JSON.stringify({
        event: 'meetings_daily',
        stalled: stalled.status === 'fulfilled' ? stalled.value : null,
        expired: expired.status === 'fulfilled' ? expired.value : null,
        tracked: tracked.status === 'fulfilled' ? tracked.value : null,
      }),
    )
    const failed = steps.find((s) => s.status === 'rejected')
    if (failed) throw failed.reason
  },
})
