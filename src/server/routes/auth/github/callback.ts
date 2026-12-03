import { route } from 'loopzero/server/define'

import { finishGithubLogin } from '../../../panel/github'

/** Where GitHub sends the browser back. The state cookie and the account list are the checks. */
export const GET = route()
  .policy('public')
  .handler(({ request }) => finishGithubLogin(request))
  .build()
