import { route } from 'loopzero/server/define'

import { avatarResponse } from '../../panel/avatar'
import { signedIn } from '../../panel/policy'
import type { Profile } from '../../panel/session'

/** The signed-in person's profile photo, through the server; 404 when the sign in gave none. */
export const GET = route()
  .policy(signedIn)
  .handler(({ ctx }) => {
    const subject = (ctx as { subject?: { profile?: Profile | null } }).subject
    return avatarResponse(subject?.profile?.picture ?? null)
  })
  .build()
