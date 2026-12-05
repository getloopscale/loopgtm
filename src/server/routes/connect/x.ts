import { route } from 'loopzero/server/define'

import { ownerOnly } from '../../panel/policy'
import { startXConnect } from '../../social/x'

/** Connects the owner's X account, so approved X cards publish as the owner. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => startXConnect())
  .build()
