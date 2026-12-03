import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { runGeo } from '../geo/store'

/** Asks the AI assistants a project's GEO prompts. Queued by the GEO route, the chat and automations. */
export default defineJob('geo-run', {
  input: z.object({ projectId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runGeo(input.projectId, { db: getDb(), signal, extendLease })
  },
})
