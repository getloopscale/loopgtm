import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { runWriteDocuments } from '../automations/tasks'
import { getDb } from '../db'
import { DOCUMENT_KINDS, type DocumentKind } from '../strategy/kinds'

const KINDS = DOCUMENT_KINDS.map((k) => k.kind) as [DocumentKind, ...DocumentKind[]]

/** Writes a project's strategy documents from its crawl. Queued by the documents route and the chat. */
export default defineJob('write-documents', {
  input: z.object({ projectId: z.uuid(), kinds: z.array(z.enum(KINDS)).min(1).optional() }),
  async handler({ input, signal, extendLease }) {
    await runWriteDocuments(input.projectId, { db: getDb(), signal, extendLease }, input.kinds)
  },
})
