import { asc, eq } from 'drizzle-orm'
import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { BrowserBusyError, defaultBrowserService } from '../browser/service'
import { getDb } from '../db'
import { drafts, slackWorkspaces } from '../db/schema'
import { FirstCommentError, postFirstComment } from '../social/linkedin-comment'
import { leadBotName } from '../slack/cards'
import { postToOwner } from '../slack/owner'

/** How long to wait for Chrome when another bot holds it, and how many times to wait. */
const BUSY_DELAY_SECONDS = 120
const BUSY_TRIES = 10

/**
 * Posts the link of a published LinkedIn post as its first comment, from the bot's Chrome. One
 * attempt per job, since a second one could comment twice; a busy Chrome is waited for here.
 */
export default defineJob('linkedin-first-comment', {
  input: z.object({ draftId: z.uuid(), waited: z.number().int().min(0).default(0) }),
  maxAttempts: 1,
  async handler({ input, queue }) {
    const db = getDb()
    try {
      await postFirstComment(db, input.draftId, {
        service: defaultBrowserService(),
        notify: async (text) => {
          const [card] = await db
            .select({ projectId: drafts.projectId, agent: drafts.agent })
            .from(drafts)
            .where(eq(drafts.id, input.draftId))
          if (!card) throw new FirstCommentError(`Card ${input.draftId} no longer exists`)
          const [workspace] = await db
            .select({ teamId: slackWorkspaces.teamId })
            .from(slackWorkspaces)
            .where(eq(slackWorkspaces.projectId, card.projectId))
            .orderBy(asc(slackWorkspaces.installedAt))
            .limit(1)
          // Without Slack the job fails with the text, so the run list shows what to paste.
          if (!workspace) throw new FirstCommentError(text)
          const sender = await leadBotName(db, card.projectId)
          await postToOwner(workspace.teamId, { text: `*${sender}*: ${text}` })
        },
      })
    } catch (error) {
      if (!(error instanceof BrowserBusyError) || input.waited >= BUSY_TRIES) throw error
      queue.enqueue(
        'linkedin-first-comment',
        { draftId: input.draftId, waited: input.waited + 1 },
        {
          idempotencyKey: `linkedin-first-comment:${input.draftId}:wait-${input.waited + 1}`,
          delaySeconds: BUSY_DELAY_SECONDS,
        },
      )
    }
  },
})
