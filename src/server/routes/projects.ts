import { desc } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../db'
import { projects } from '../db/schema'
import { ownerOnly } from '../panel/policy'

/** The site's origin with a trailing slash: one project per site, whatever path the owner typed. */
export function siteOrigin(url: string): string {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`A project site must be an http(s) URL, got ${parsed.protocol}`)
  }
  return `${parsed.origin}/`
}

export const GET = route()
  .policy(ownerOnly)
  .handler(async () => getDb().select().from(projects).orderBy(desc(projects.createdAt)))
  .build()

/** Creates a project and queues its first crawl, which the response does not wait for. */
export const POST = route()
  .policy(ownerOnly)
  .body(z.object({ name: z.string().trim().min(1).max(120), siteUrl: z.url() }))
  .handler(async ({ body, ctx }) => {
    const [project] = await getDb()
      .insert(projects)
      .values({ name: body.name, siteUrl: siteOrigin(body.siteUrl) })
      .onConflictDoNothing()
      .returning()
    if (!project) {
      return Response.json(
        { error: 'project_exists', message: 'This site already has a project' },
        { status: 409 },
      )
    }
    ctx.queue.enqueue('crawl-site', { projectId: project.id })
    return Response.json(project, { status: 201 })
  })
  .build()
