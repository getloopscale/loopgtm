import { route } from 'loopzero/server/define'

import { ownerOnly } from '../../../panel/policy'
import { finishLinkedinConnect } from '../../../social/linkedin'

/** Where LinkedIn sends the owner back. The state cookie and the owner's session are the checks. */
export const GET = route()
  .policy(ownerOnly)
  .handler(({ request }) => finishLinkedinConnect(request))
  .build()
