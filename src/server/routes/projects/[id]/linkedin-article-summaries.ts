import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { setLinkedinArticleSummaries } from '../../../team/store'

/** Whether each published article becomes a LinkedIn post on its own, or waits for the week plan. */
export const PUT = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ linkedinArticleSummaries: z.boolean() }))
  .handler(async ({ params, body }) => {
    const row = await setLinkedinArticleSummaries(getDb(), params.id, body.linkedinArticleSummaries)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
