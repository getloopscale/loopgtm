import { route } from 'loopzero/server/define'

import { ownerOnly } from '../../panel/policy'
import { startTiktokConnect } from '../../social/tiktok'

/** Connects a TikTok account, the one the owner is signed in to on tiktok.com. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => startTiktokConnect())
  .build()
