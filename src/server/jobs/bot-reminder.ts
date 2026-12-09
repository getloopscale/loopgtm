import { defineJob } from 'loopzero/server/jobs'

import { REMINDER_JOB, reminderInputSchema, runReminder } from '../bots/reminders'
import { getDb } from '../db'
import { ownerIdFrom } from '../telegram/bot'

/**
 * Runs a reminder a bot set for itself, at the time it asked. One attempt: the bot's answer is a
 * model call, and its delivery is retried by the outbox, not by running the bot again.
 */
export default defineJob(REMINDER_JOB, {
  input: reminderInputSchema,
  maxAttempts: 1,
  async handler({ input, signal }) {
    await runReminder(getDb(), input, { ownerChatId: ownerIdFrom(), signal })
  },
})
