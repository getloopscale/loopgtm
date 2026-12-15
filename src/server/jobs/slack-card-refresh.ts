import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { publicOrigin } from '../oauth-state'
import { refreshSlackCard } from '../slack/cards'
import { updateMessage } from '../slack/owner'

/** Updates a card's Slack message once the card was decided, published or edited. */
export default defineJob('slack-card-refresh', {
  input: z.object({ cardId: z.uuid() }),
  maxAttempts: 5,
  async handler({ input }) {
    await refreshSlackCard(
      getDb(),
      input.cardId,
      { queueUrl: `${publicOrigin(process.env)}/queue` },
      updateMessage,
    )
  },
})
