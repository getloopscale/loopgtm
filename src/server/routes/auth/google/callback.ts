import { route } from 'loopzero/server/define'

import { finishGoogleLogin } from '../../../panel/google'

/** Where Google sends the browser back. The flow cookie, the ID token and the email list are the checks. */
export const GET = route()
  .policy('public')
  .handler(({ request }) => finishGoogleLogin(request))
  .build()
