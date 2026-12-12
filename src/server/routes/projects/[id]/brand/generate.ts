import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb, type Database } from '../../../../db'
import { projects } from '../../../../db/schema'
import { editProject, memberLogin } from '../../../../panel/policy'

/**
 * Queues a generation of the project's kit from its site, or answers 404 when there is no such
 * project. The response does not wait: the new version shows in the history when the job ends.
 */
export async function startGeneration(
  db: Database,
  projectId: string,
  author: string,
  enqueue: (input: { projectId: string; author: string }) => void,
): Promise<Response> {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) {
    return Response.json(
      { error: 'not_found', message: 'No project with this id' },
      { status: 404 },
    )
  }
  enqueue({ projectId: project.id, author })
  return Response.json({ queued: true }, { status: 202 })
}

/** Generates the kit from the site: active at once when the project has none, otherwise proposed. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params, ctx }) => {
    const login = memberLogin(ctx.subject)
    return startGeneration(getDb(), params.id, login ? `github:${login}` : 'owner', (input) =>
      ctx.queue.enqueue('generate-brand', input),
    )
  })
  .build()
