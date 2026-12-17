import { route } from 'loopzero/server/define'

import { ownerOnly } from '../../../panel/policy'
import { finishTiktokConnect } from '../../../social/tiktok'

/** Where TikTok sends the owner back. The state cookie and the owner's session are the checks. */
export const GET = route()
  .policy(ownerOnly)
  .handler(({ request }) => finishTiktokConnect(request))
  .build()
