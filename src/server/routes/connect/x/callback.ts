import { route } from 'loopzero/server/define'

import { ownerOnly } from '../../../panel/policy'
import { finishXConnect } from '../../../social/x'

/** Where X sends the owner back. The state cookie and the owner's session are the checks. */
export const GET = route()
  .policy(ownerOnly)
  .handler(({ request }) => finishXConnect(request))
  .build()
