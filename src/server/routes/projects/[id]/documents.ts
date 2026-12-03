import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { projects } from '../../../db/schema'
import { editProject, viewProject } from '../../../panel/policy'
import { DOCUMENT_KINDS, type DocumentKind } from '../../../strategy/kinds'
import { listDocuments } from '../../../strategy/pg-documents'

const KINDS = DOCUMENT_KINDS.map((k) => k.kind) as [DocumentKind, ...DocumentKind[]]

/** The project's strategy documents, each with the cited pages that changed since it was written. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => listDocuments(getDb(), params.id))
  .build()

/** Writes (or rewrites) the documents named, or all six. The response does not wait for them. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ kinds: z.array(z.enum(KINDS)).min(1).optional() }))
  .handler(async ({ params, body, ctx }) => {
    const [project] = await getDb().select().from(projects).where(eq(projects.id, params.id))
    if (!project) return Response.json({ error: 'not_found' }, { status: 404 })
    ctx.queue.enqueue('write-documents', { projectId: project.id, kinds: body.kinds })
    return Response.json({ queued: body.kinds ?? KINDS }, { status: 202 })
  })
  .build()
