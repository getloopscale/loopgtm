import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { LANGUAGES, setLinkedinLanguage, type ProjectLanguage } from '../../../team/store'

/** Sets the language of the project's LinkedIn posts, or with null makes them follow the project's. */
export const PUT = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(
    z.object({
      linkedinLanguage: z.enum(LANGUAGES as [ProjectLanguage, ...ProjectLanguage[]]).nullable(),
    }),
  )
  .handler(async ({ params, body }) => {
    const row = await setLinkedinLanguage(getDb(), params.id, body.linkedinLanguage)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
