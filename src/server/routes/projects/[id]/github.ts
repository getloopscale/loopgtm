import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { followRepos, GitHubRepoError, MAX_REPOS, repoSummaries } from '../../../github/store'
import { editProject, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The GitHub repositories the project follows, with their stars and last 7 days. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({ repos: await repoSummaries(getDb(), params.id) }))
  .build()

/** Follows repositories, named `owner/name` or by address. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(z.object({ repos: z.array(z.string().trim().min(3).max(200)).min(1).max(MAX_REPOS) }))
  .handler(async ({ params, body }) => {
    try {
      return await followRepos(getDb(), params.id, body.repos)
    } catch (error) {
      if (error instanceof GitHubRepoError) {
        return Response.json({ error: 'invalid', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
