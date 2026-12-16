import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { computerLink } from '../../../bots/browser-tools'
import { defaultBrowserService } from '../../../browser/service'
import { getDb } from '../../../db'
import { ownerOnly } from '../../../panel/policy'
import { linkedinConnected } from '../../../social/linkedin'
import { publishingAccounts } from '../../../social/publishing-accounts'
import { xApiAccount, xConnected, xOtherAccounts } from '../../../social/x'

/** Every account the project's cards go out from, who uses it and whether its sign-in holds. */
export const GET = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) => {
    const service = defaultBrowserService()
    const view = await publishingAccounts(getDb(), params.id, {
      apiAccount: xApiAccount,
      otherAccounts: xOtherAccounts(),
      xConnected: xConnected(),
      linkedinConnected: linkedinConnected(),
      signedIn: service ? (profile, site) => service.signedIn(profile, site) : null,
      computerLink: (projectId, handle) => computerLink(projectId, handle),
    })
    return view ?? Response.json({ error: 'not_found' }, { status: 404 })
  })
  .build()
