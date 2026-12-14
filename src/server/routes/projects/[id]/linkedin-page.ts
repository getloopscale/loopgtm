import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { linkedinPageId } from '../../../../shared/linkedin-page'
import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { setLinkedinPage } from '../../../team/store'

/**
 * Sets the LinkedIn company page the bots post on from their browser, from the page's address; with
 * null they post on the profile signed in on their Chrome.
 */
export const PUT = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .body(
    z.object({
      linkedinPage: z
        .string()
        .trim()
        .max(300)
        .refine((url) => linkedinPageId(url) !== null, {
          message:
            'Give the address of a LinkedIn company page, like https://www.linkedin.com/company/acme/',
        })
        .nullable(),
    }),
  )
  .handler(async ({ params, body }) => {
    const page = body.linkedinPage === null ? null : linkedinPageId(body.linkedinPage)
    const row = await setLinkedinPage(getDb(), params.id, page)
    return row ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
