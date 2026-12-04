import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { latestAudit } from '../../../audit/run'
import { getDb } from '../../../db'
import { editProject, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The latest SEO audit of the project, with its findings and speed scores. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({ audit: await latestAudit(getDb(), params.id) }))
  .build()

/** Starts a new audit; it runs as a job and the GET shows it when it ends. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .handler(async ({ params, ctx }) => {
    ctx.queue.enqueue('audit-site', { projectId: params.id })
    return Response.json({ queued: true }, { status: 202 })
  })
  .build()
