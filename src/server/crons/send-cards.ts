import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { ownerIdFrom, sendTelegram } from '../telegram/bot'
import { cardMessage, sendNewCards } from '../telegram/cards'

/**
 * Every minute, sends the owner each new card of the queue on Telegram, with Approve and Skip
 * buttons. Without a bot token or an owner there is nobody to send to, and the cards wait.
 */
export default defineCron('send-cards', {
  schedule: '* * * * *',
  async handler() {
    const token = process.env.TELEGRAM_BOT_TOKEN
    const ownerId = ownerIdFrom()
    if (!token || ownerId === null) return
    // A private chat's id is the user's id, so the owner's chat is their user id.
    await sendNewCards(getDb(), (card) =>
      sendTelegram({ token, chatId: ownerId, ...cardMessage(card) }),
    )
  },
})
