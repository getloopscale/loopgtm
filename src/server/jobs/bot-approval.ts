import { defineJob } from 'loopzero/server/jobs'

import { answerApproval, APPROVAL_JOB, approvalStore, approvalTapSchema } from '../bots/approvals'
import { resumeBotTurn } from '../bots/conversation'
import { getDb } from '../db'

/**
 * Applies the owner's tap on a bot's request and resumes the bot's turn: an approved task starts,
 * a denied one does not, and the bot says what came of it in the conversation it was asked in. One
 * attempt only: a resume that failed puts the request back, so the owner can tap again, and a
 * second automatic attempt could start the task twice.
 */
export default defineJob(APPROVAL_JOB, {
  input: approvalTapSchema,
  maxAttempts: 1,
  async handler({ input, signal }) {
    const db = getDb()
    const outcome = await answerApproval(db, input.approvalId, input.approved, {
      store: await approvalStore(),
      resume: (pending, decisions) => resumeBotTurn(db, pending, decisions, { signal }),
    })
    console.log(
      JSON.stringify({
        event: 'bot_approval',
        approvalId: input.approvalId,
        approved: input.approved,
        by: input.by,
        outcome,
      }),
    )
  },
})
