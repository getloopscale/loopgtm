import { route } from 'loopzero/server/define'

import { startGoogleConnect } from '../../google/oauth'
import { ownerOnly } from '../../panel/policy'

/** Connects the owner's Google account, for Search Console, Analytics and Google Ads. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => startGoogleConnect())
  .build()
