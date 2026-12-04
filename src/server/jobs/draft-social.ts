import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runSocialDrafts } from '../social/drafts'

/** Writes new X or LinkedIn posts into the approval queue. Queued by the chat and over MCP. */
export default defineJob('draft-social', {
  input: z.object({ projectId: z.uuid(), channel: z.enum(['x', 'linkedin']) }),
  // A second attempt would queue the posts twice.
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runSocialDrafts(input.projectId, input.channel, { db: getDb(), signal, extendLease })
  },
})
