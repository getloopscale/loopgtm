// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/routes/panel/me.ts. See NOTICE.
import { route } from 'loopzero/server/define'

import { memberLogin } from '../../panel/policy'
import type { Profile } from '../../panel/session'

/**
 * Whether this browser is signed in, and as whom, so the interface knows whether to show the login
 * and the owner's settings. `member` is the GitHub login of an invited team member; `name` and
 * `picture` come from the sign in.
 */
export const GET = route()
  .policy('public')
  .handler(({ ctx }) => {
    const subject = (ctx as { subject?: { id?: string; profile?: Profile | null } }).subject
    const profile = subject?.profile ?? null
    return {
      owner: subject?.id === 'owner',
      member: memberLogin(subject),
      name: profile?.name ?? null,
      // The photo goes through `/api/panel/avatar`, since the panel loads no image from elsewhere.
      picture: profile?.picture ? '/api/panel/avatar' : null,
    }
  })
  .build()
