import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runAudit } from '../audit/run'
import { getDb } from '../db'

/** Audits a project's site. Queued by the audit route, the chat and automations. */
export default defineJob('audit-site', {
  input: z.object({ projectId: z.uuid() }),
  maxAttempts: 1,
  async handler({ input, signal, extendLease }) {
    await runAudit(input.projectId, { db: getDb(), signal, extendLease })
  },
})
