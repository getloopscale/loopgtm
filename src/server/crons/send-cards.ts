import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { ownerIdFrom } from '../telegram/bot'
import { cardMessage, sendNewCards } from '../telegram/cards'
import { sharedTransport } from '../telegram/transport'

/**
 * Every minute, sends the owner each new card of the queue on Telegram, with Approve and Skip
 * buttons. Without a bot token or an owner there is nobody to send to, and the cards wait.
 */
export default defineCron('send-cards', {
  schedule: '* * * * *',
  async handler() {
    const ownerId = ownerIdFrom()
    if (!process.env.TELEGRAM_BOT_TOKEN || ownerId === null) return
    const transport = sharedTransport()
    // A private chat's id is the user's id, so the owner's chat is their user id.
    await sendNewCards(getDb(), async (card) => {
      const { text, buttons } = cardMessage(card)
      await transport.send({ chatId: ownerId }, text, { buttons })
    })
  },
})
