import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { publicOrigin } from '../oauth-state'
import { refreshSlackCard } from '../slack/cards'
import { updateMessage } from '../slack/owner'
import { cardAccount } from '../social/accounts'
import { xApiAccount, xOtherAccounts } from '../social/x'

/** Updates a card's Slack message once the card was decided, published or edited. */
export default defineJob('slack-card-refresh', {
  input: z.object({ cardId: z.uuid() }),
  maxAttempts: 5,
  async handler({ input }) {
    const db = getDb()
    await refreshSlackCard(
      db,
      input.cardId,
      {
        queueUrl: `${publicOrigin(process.env)}/queue`,
        account: (card) => cardAccount(db, card, xApiAccount, xOtherAccounts()),
      },
      updateMessage,
    )
  },
})
