import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { GitHubAppError } from '../../../../github/app'
import { ownerOnly } from '../../../../panel/policy'
import { reachableSiteRepos } from '../../../../publishers/project-repo'

/**
 * The repositories the LoopGTM GitHub App can reach, for the Repository picker in Setup. Owner only:
 * the list spans every installation of the App, not just this project's.
 */
export const GET = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .handler(async () => {
    try {
      return await reachableSiteRepos()
    } catch (error) {
      if (error instanceof GitHubAppError) {
        return Response.json(
          { error: 'github_app', message: error.message },
          { status: error.retryable ? 502 : 422 },
        )
      }
      throw error
    }
  })
  .build()
