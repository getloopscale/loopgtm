import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { editProject } from '../../../../panel/policy'
import { removeKeyword } from '../../../../ranks/store'

/** Stops tracking a keyword and deletes its history. */
export const DELETE = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), keywordId: z.uuid() }))
  .handler(async ({ params }) => {
    const row = await removeKeyword(getDb(), params.id, params.keywordId)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
