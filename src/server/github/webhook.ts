/**
 * The webhook of the LoopGTM GitHub App. A product pipeline publishes a GitHub Release when a
 * version goes live; GitHub tells the App, and the release posts of every project that follows the
 * repository are queued right away, without waiting for the daily releases run.
 */
import { defineWebhook, dispatchWebhook, github } from 'loopzero/server/webhook'
import { z } from 'zod'

import type { TaskQueue } from '../automations/start-task'

const releaseDelivery = z.object({
  action: z.string(),
  release: z.object({ id: z.number(), draft: z.boolean(), prerelease: z.boolean() }),
  repository: z.object({ full_name: z.string() }),
})

export type GitHubWebhookDeps = {
  secret: string | undefined
  /** The projects that follow a repository, by its lower case `owner/name`. */
  projectsFollowing: (repo: string) => Promise<string[]>
  enqueue: TaskQueue['enqueue']
}

/**
 * Answers one delivery. Only `released` counts: GitHub sends it when a full release is published,
 * including a draft made public and a pre-release promoted, which is the moment the version is
 * installable. A repeated delivery queues nothing new, because each job carries the project and the
 * release in its idempotency key; the run itself also never writes twice about a release.
 */
export async function githubWebhook(request: Request, deps: GitHubWebhookDeps): Promise<Response> {
  if (!deps.secret) {
    return Response.json(
      { error: 'not_configured', message: 'GITHUB_APP_WEBHOOK_SECRET is not set' },
      { status: 503 },
    )
  }
  const definition = defineWebhook({
    verify: github({ secret: deps.secret }),
    async handler({ request: delivery, rawBody }) {
      const event = delivery.headers.get('x-github-event')
      if (event !== 'release') return Response.json({ ignored: event ?? 'unknown' })
      const parsed = releaseDelivery.safeParse(JSON.parse(rawBody))
      if (!parsed.success) {
        return Response.json(
          { error: 'invalid', message: `Not a release delivery: ${parsed.error.message}` },
          { status: 400 },
        )
      }
      const { action, release, repository } = parsed.data
      if (action !== 'released' || release.draft || release.prerelease) {
        return Response.json({ ignored: action }, { status: 202 })
      }
      const projects = await deps.projectsFollowing(repository.full_name.toLowerCase())
      for (const projectId of projects) {
        await deps.enqueue({
          name: 'release-posts',
          input: { projectId },
          idempotencyKey: `release-posts:${projectId}:${release.id}`,
        })
      }
      return Response.json({ queued: projects.length }, { status: 202 })
    },
  })
  return dispatchWebhook(definition, request)
}
