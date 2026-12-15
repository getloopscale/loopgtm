import { defineCron } from 'loopzero/server/cron'

import { approvalStore, settleExpiredRequests } from '../bots/approvals'
import { resumeBotTurn } from '../bots/conversation'
import { getDb } from '../db'

/**
 * Every ten minutes, answers each bot request the owner left for a day as denied: the bot's turn
 * resumes without the task and says so in its conversation, so nothing waits forever.
 */
export default defineCron('expire-approvals', {
  schedule: '*/10 * * * *',
  async handler() {
    const db = getDb()
    const settled = await settleExpiredRequests(db, {
      store: await approvalStore(),
      resume: (pending, decisions) => resumeBotTurn(db, pending, decisions),
    })
    if (settled > 0) console.log(JSON.stringify({ event: 'bot_approvals_expired', settled }))
  },
})
