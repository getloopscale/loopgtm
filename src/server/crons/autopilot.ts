import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { approveForAutopilot, publishKey } from '../queue/store'

/**
 * Every minute, approves the waiting blog cards of the projects on autopilot and queues their
 * publish. Social cards never pass here: they wait for the owner's tap in Slack.
 */
export default defineCron('autopilot', {
  schedule: '* * * * *',
  async handler({ queue }) {
    await approveForAutopilot(getDb(), (draftId, version) => {
      queue.enqueue(
        'publish-draft',
        { draftId, version },
        { idempotencyKey: publishKey(draftId, version) },
      )
    })
  },
})
