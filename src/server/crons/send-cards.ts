import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { jobBackend } from '../db/job-backend'
import { ownerIdFrom } from '../telegram/bot'
import { queueNewCards } from '../telegram/cards'

/**
 * Every minute, queues a Telegram send for each new card of the queue, which the telegram-card job
 * delivers with Approve and Skip buttons. Without a bot token or an owner there is nobody to send
 * to, and the cards wait.
 */
export default defineCron('send-cards', {
  schedule: '* * * * *',
  async handler() {
    if (!process.env.TELEGRAM_BOT_TOKEN || ownerIdFrom() === null) return
    await queueNewCards(getDb(), (job) => jobBackend().enqueue(job))
  },
})
