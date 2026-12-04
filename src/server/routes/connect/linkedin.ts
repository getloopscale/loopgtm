import { route } from 'loopzero/server/define'

import { ownerOnly } from '../../panel/policy'
import { startLinkedinConnect } from '../../social/linkedin'

/** Connects the owner's LinkedIn account, so approved LinkedIn cards publish as the owner. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => startLinkedinConnect())
  .build()
