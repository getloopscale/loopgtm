import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { editProject } from '../../../../panel/policy'
import { DOCUMENT_KINDS, type DocumentKind } from '../../../../strategy/kinds'
import { editDocument } from '../../../../strategy/pg-documents'

const KINDS = DOCUMENT_KINDS.map((k) => k.kind) as [DocumentKind, ...DocumentKind[]]

/** Saves the owner's edit of one document. */
export const PUT = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), kind: z.enum(KINDS) }))
  .body(z.object({ content: z.string().min(1).max(200_000) }))
  .handler(async ({ params, body }) => {
    const row = await editDocument(getDb(), params.id, params.kind, body.content)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
