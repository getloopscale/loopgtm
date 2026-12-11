import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runHandOff } from '../bots/handoff-run'
import { getDb } from '../db'
import { jobBackend } from '../db/job-backend'

/**
 * Runs a task one bot handed to a teammate, then sends the answer back to the bot that asked.
 * One attempt: a failure stays in the job log.
 */
export default defineJob('bot-handoff', {
  input: z.object({
    projectId: z.uuid(),
    from: z.string(),
    to: z.string(),
    task: z.string(),
    depth: z.number().int().min(1),
    reply: z.boolean().optional(),
  }),
  maxAttempts: 1,
  async handler({ input, signal }) {
    await runHandOff(getDb(), input, {
      signal,
      enqueue: (job) => jobBackend().enqueue({ name: 'bot-handoff', input: job }),
    })
  },
})
