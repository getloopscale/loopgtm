import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { expireWaitingCards } from '../meetings/actions'
import { diagnosisMeetings } from '../meetings/diagnosis-trigger'
import { packDeps } from '../meetings/pack/sources'
import { failStalledMeetings } from '../meetings/start'
import { enqueueMeetingRun } from '../meetings/tools'
import { trackTargets } from '../meetings/tracking'
import { chatgptConnection } from '../models/chatgpt-login'
import { buildOverview } from '../overview/build'
import { overviewDeps } from '../overview/deps'
import { teamProjectId } from '../team/home'

/**
 * Once a day: fails the meetings that stopped moving, skips the action cards that waited a week,
 * reads the number of every started action again, judging those past their deadline, and calls a
 * weekly-diagnosis meeting when the team project's marketing numbers are in trouble. Each step runs
 * even when one before it failed; the first failure is thrown once all have run.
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
    // After the sweep, so a stalled meeting no longer holds its project.
    const diagnosis = await Promise.allSettled([
      diagnosisMeetings(db, {
        now,
        // The team lives in one project and meets there; the other projects have no team of their own.
        projectIds: async () => [await teamProjectId(db)],
        overview: (projectId) => buildOverview(projectId, overviewDeps()),
        chatgptConnected: () => chatgptConnection().connected,
        enqueue: enqueueMeetingRun,
        log: (line) => console.info(line),
      }),
    ])
    const [stalled, expired, tracked] = steps
    const [diagnosed] = diagnosis
    const settled = <T>(s: PromiseSettledResult<T> | undefined) =>
      s?.status === 'fulfilled' ? s.value : null
    console.log(
      JSON.stringify({
        event: 'meetings_daily',
        stalled: settled(stalled),
        expired: settled(expired),
        tracked: settled(tracked),
        diagnosis_meetings: settled(diagnosed),
      }),
    )
    const failed = [...steps, ...diagnosis].find((s) => s.status === 'rejected')
    if (failed) throw failed.reason
  },
})
