// Adapted from getloopscale/aifactory (Apache-2.0), src/server/routes/panel/me.ts. See NOTICE.
import { route } from 'loopzero/server/define'

import { memberLogin } from '../../panel/policy'

/**
 * Whether this browser is signed in, and as whom, so the interface knows whether to show the login
 * and the owner's settings. `member` is the GitHub login of an invited team member.
 */
export const GET = route()
  .policy('public')
  .handler(({ ctx }) => {
    const subject = (ctx as { subject?: { id?: string } }).subject
    return { owner: subject?.id === 'owner', member: memberLogin(subject) }
  })
  .build()
