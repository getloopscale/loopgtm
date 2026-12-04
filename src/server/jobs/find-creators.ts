import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runFindCreators } from '../influencers/find'

/** Builds the list of creators who reach the personas. Queued by the chat and over MCP. */
export default defineJob('find-creators', {
  input: z.object({ projectId: z.uuid() }),
  // Safe to repeat: a creator already listed is skipped. OpenAI answers server_is_overloaded at times.
  maxAttempts: 3,
  async handler({ input, signal, extendLease }) {
    await runFindCreators(input.projectId, { db: getDb(), signal, extendLease })
  },
})
