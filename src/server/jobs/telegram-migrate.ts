import { defineJob } from 'loopzero/server/jobs'

import { getDb } from '../db'
import { moveLinkedChat } from '../telegram/groups'
import { chatMigrationSchema } from '../telegram/updates'

/**
 * Follows a linked group that became a supergroup, so the bot keeps answering there with the same
 * project and threads. Safe to retry: a second run finds nothing left to move.
 */
export default defineJob('telegram-migrate', {
  input: chatMigrationSchema,
  async handler({ input }) {
    await moveLinkedChat(getDb(), input.fromChatId, input.toChatId)
  },
})
