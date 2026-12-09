import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { botMemory, REMEMBER_OWNER_MESSAGE_JOB } from '../memory/default'

/**
 * Keeps what one of the owner's messages says in the bot's memory. LoopMem's extraction calls a
 * model, so it runs here and not while the owner waits for the answer. The message id makes a
 * second try store nothing new.
 */
export default defineJob(REMEMBER_OWNER_MESSAGE_JOB, {
  input: z.object({ botId: z.uuid(), messageId: z.uuid(), text: z.string().min(1) }),
  maxAttempts: 3,
  async handler({ input }) {
    await botMemory().extract(input)
  },
})
