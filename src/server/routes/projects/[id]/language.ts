import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { LANGUAGES, setProjectLanguage, type ProjectLanguage } from '../../../team/store'

/** Sets the language of the project's interface, of its agents' messages and of its new content. */
export const PUT = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ language: z.enum(LANGUAGES as [ProjectLanguage, ...ProjectLanguage[]]) }))
  .handler(async ({ params, body }) => {
    const row = await setProjectLanguage(getDb(), params.id, body.language)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
