import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { removeFeed } from '../../../../news/store'
import { editProject } from '../../../../panel/policy'

/** Stops reading a feed. The Hacker News and Reddit searches stay; they follow the strategy. */
export const DELETE = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), sourceId: z.uuid() }))
  .handler(async ({ params }) => {
    const row = await removeFeed(getDb(), params.id, params.sourceId)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
