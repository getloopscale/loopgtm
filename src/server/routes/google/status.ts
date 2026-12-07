import { route } from 'loopzero/server/define'

import { googleStatus } from '../../google/status'
import { ownerOnly } from '../../panel/policy'

/** Whether the owner's Google account is connected, and which permissions it grants. */
export const GET = route()
  .policy(ownerOnly)
  .handler(() => googleStatus())
  .build()
