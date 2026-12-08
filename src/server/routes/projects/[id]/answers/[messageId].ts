import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { readAnswer } from '../../../../analysis/store'
import { getDb } from '../../../../db'
import { viewProject } from '../../../../panel/policy'

/**
 * One analyst answer with every result it cites: the query, the rows, the period, the source and
 * when it was read. The panel opens it from a number in the conversation or from a chat app's link.
 */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid(), messageId: z.uuid() }))
  .handler(async ({ params }) => {
    const answer = await readAnswer(getDb(), params.id, params.messageId)
    if (!answer) return Response.json({ error: 'not_found' }, { status: 404 })
    return { answer }
  })
  .build()
