import { route } from 'loopzero/server/define'

import { startGithubLogin } from '../../panel/github'

/** Starts the GitHub login. Nobody is signed in yet, so it is public; it changes nothing. */
export const GET = route()
  .policy('public')
  .handler(() => startGithubLogin())
  .build()
