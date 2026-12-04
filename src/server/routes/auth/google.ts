import { route } from 'loopzero/server/define'

import { startGoogleLogin } from '../../panel/google'

/** Starts the Google sign in. Nobody is signed in yet, so it is public; it changes nothing. */
export const GET = route()
  .policy('public')
  .handler(() => startGoogleLogin())
  .build()
