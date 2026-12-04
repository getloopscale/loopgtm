import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { editProject, viewProject } from '../../../panel/policy'
import { addKeywords, rankHistory } from '../../../ranks/store'

const params = z.object({ id: z.uuid() })

/** The tracked keywords with their Google position per day. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({ keywords: await rankHistory(getDb(), params.id) }))
  .build()

/** Adds keywords to track. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(z.object({ keywords: z.array(z.string().trim().min(2).max(200)).min(1).max(100) }))
  .handler(async ({ params, body }) => addKeywords(getDb(), params.id, body.keywords))
  .build()
