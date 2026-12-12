import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { answerDeps } from '../meetings/answer-now'
import { answerQuestion } from '../meetings/engine'

/**
 * A bot's answer to a question the owner asked in a meeting, keyed by the message. The route also
 * answers at once in its own process; this job is what answers when that run was lost, and it makes
 * no call when the answer is already stored.
 */
export default defineJob('meeting-answer', {
  input: z.object({ messageId: z.uuid(), projectId: z.uuid() }),
  maxAttempts: 2,
  maxRunSeconds: 300,
  async handler({ input, signal, attempt }) {
    await answerQuestion(
      getDb(),
      input.messageId,
      answerDeps(input.projectId, signal, attempt >= 2),
    )
  },
})
