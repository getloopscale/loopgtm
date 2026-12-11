import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { ownerOnly, viewProject } from '../../../panel/policy'
import {
  appInstallUrl,
  connectedSiteRepo,
  connectSiteRepo,
  SiteRepoError,
  siteRepoSchema,
} from '../../../publishers/project-repo'

const params = z.object({ id: z.uuid() })

/** The GitHub repository the project's articles and code fixes go to, and the App's install link. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => {
    const repo = await connectedSiteRepo(getDb(), params.id)
    if (repo === undefined) return Response.json({ error: 'not_found' }, { status: 404 })
    return { repo, installUrl: appInstallUrl() }
  })
  .build()

/**
 * Connects a repository, or disconnects it with `null`. It is refused unless the LoopGTM GitHub App
 * is installed on it and the base branch exists.
 */
export const PUT = route()
  .policy(ownerOnly)
  .params(params)
  .body(z.object({ repo: siteRepoSchema.nullable() }))
  .handler(async ({ params, body }) => {
    try {
      return { repo: await connectSiteRepo(getDb(), params.id, body.repo) }
    } catch (error) {
      if (error instanceof SiteRepoError) {
        return Response.json(
          { error: error.status === 404 ? 'not_found' : 'refused', message: error.message },
          { status: error.status },
        )
      }
      throw error
    }
  })
  .build()
