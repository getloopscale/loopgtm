import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { CodeFixError, listCodeFixes, queueCodeFix } from '../../../codefix/store'
import { getDb } from '../../../db'
import { editProject, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The fixes the coding agent made, newest first. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({ fixes: await listCodeFixes(getDb(), params.id) }))
  .build()

/** Asks the coding agent to fix an audit finding or a GEO gap with a pull request. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(z.object({ source: z.enum(['audit', 'geo']), sourceId: z.uuid() }))
  .handler(async ({ params, body, ctx }) => {
    try {
      const row = await queueCodeFix(getDb(), { ...body, projectId: params.id }, (fixId) => {
        ctx.queue.enqueue('code-fix', { fixId })
      })
      return Response.json(row, { status: 202 })
    } catch (error) {
      if (error instanceof CodeFixError) {
        return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
      }
      throw error
    }
  })
  .build()
