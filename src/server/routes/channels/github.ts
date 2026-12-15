import { route } from 'loopzero/server/define'

import { jobBackend } from '../../db/job-backend'
import { getDb } from '../../db'
import { githubWebhook } from '../../github/webhook'
import { projectsFollowing } from '../../github/store'

/**
 * `POST /api/channels/github`, the webhook address of the LoopGTM GitHub App. Public because GitHub
 * cannot sign in or send the CSRF header; the `X-Hub-Signature-256` check in `githubWebhook` is
 * what lets a delivery in.
 */
export const POST = route()
  .policy('public')
  // GitHub sends no browser headers; its signature, not the CSRF gate, authenticates it.
  .csrf(false)
  .handler(async ({ request }) =>
    githubWebhook(request, {
      secret: process.env.GITHUB_APP_WEBHOOK_SECRET,
      projectsFollowing: (repo) => projectsFollowing(getDb(), repo),
      enqueue: (job) => jobBackend().enqueue(job),
    }),
  )
  .build()
