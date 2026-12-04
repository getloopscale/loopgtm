import { route } from 'loopzero/server/define'

import { ownerOnly } from '../panel/policy'
import { connections } from '../social/connections'

/** The social platforms and whether each one is connected. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => connections())
  .build()
