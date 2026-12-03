import { route } from 'loopzero/server/define'

import { startGoogleConnect } from '../../google/oauth'
import { ownerOnly } from '../../panel/policy'

/** Connects the owner's Google account (read only), for Search Console and Analytics. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => startGoogleConnect())
  .build()
