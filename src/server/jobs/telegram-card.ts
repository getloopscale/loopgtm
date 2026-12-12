import { defineJob } from 'loopzero/server/jobs'
import { deliverQueued, DeliveryRouter } from 'loopzero-gateway'
import { z } from 'zod'

import { getDb } from '../db'
import { publicOrigin } from '../oauth-state'
import { ownerIdFrom } from '../telegram/bot'
import { CARD_DELIVERY_JOB, cardMessage, deliverCard } from '../telegram/cards'
import { sharedTransport } from '../telegram/transport'

/** Raised when a card cannot go out because there is no owner to send it to. */
export class CardOwnerError extends Error {
  constructor() {
    super('TELEGRAM_OWNER_ID is not set, so a card has nobody to go to')
    this.name = 'CardOwnerError'
  }
}

/**
 * Sends one queue card to the owner's private chat through the gateway's delivery, which tells a
 * failure a retry may fix (network, rate limit) from a refusal. The card is marked only after
 * Telegram took it, so a failed attempt leaves it for the next one.
 */
export default defineJob(CARD_DELIVERY_JOB, {
  input: z.object({ cardId: z.uuid() }),
  maxAttempts: 5,
  async handler({ input, signal }) {
    const ownerId = ownerIdFrom()
    if (ownerId === null) throw new CardOwnerError()
    const transport = sharedTransport()
    await transport.me()
    const router = new DeliveryRouter()
    router.register(transport.adapter)
    await deliverCard(getDb(), input.cardId, async (card) => {
      const { text, buttons } = cardMessage(card, {
        queueUrl: `${publicOrigin(process.env)}/queue`,
      })
      // A private chat's id is the user's id, so the owner's chat is their user id.
      await deliverQueued(
        router,
        { platform: 'telegram', channel: { id: String(ownerId), type: 'dm' }, text, buttons },
        { signal },
      )
    })
  },
})
