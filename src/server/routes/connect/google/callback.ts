import { route } from 'loopzero/server/define'

import { finishGoogleConnect } from '../../../google/oauth'
import { ownerOnly } from '../../../panel/policy'

/** Where Google sends the owner back. The state cookie and the owner's session are the checks. */
export const GET = route()
  .policy(ownerOnly)
  .handler(({ request }) => finishGoogleConnect(request))
  .build()
