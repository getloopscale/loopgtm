import { desc } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../db'
import { projects } from '../db/schema'
import { memberLogin, ownerOnly, signedIn } from '../panel/policy'
import { chooseTeamProject } from '../team/home'
import { memberRoles } from '../team/store'
import { projectSite } from '../../shared/site'

/**
 * The projects this person may open, newest first, each with their role on it (all of them for the
 * owner) and whether the team lives in it.
 */
export const GET = route()
  .policy(signedIn)
  .handler(async ({ ctx }) => {
    const rows = await getDb().select().from(projects).orderBy(desc(projects.createdAt))
    const teamId = rows.length > 0 ? chooseTeamProject(rows.map((p) => p.id).reverse()) : null
    const all = rows.map((p) => ({ ...p, team: p.id === teamId }))
    const login = memberLogin(ctx.subject)
    if (!login) return all.map((p) => ({ ...p, role: 'owner' as const }))
    const roles = new Map((await memberRoles(getDb(), login)).map((r) => [r.projectId, r.role]))
    return all.filter((p) => roles.has(p.id)).map((p) => ({ ...p, role: roles.get(p.id)! }))
  })
  .build()

/** Creates a project and queues its first crawl, which the response does not wait for. */
export const POST = route()
  .policy(ownerOnly)
  .body(z.object({ name: z.string().trim().min(1).max(120), siteUrl: z.url() }))
  .handler(async ({ body, ctx }) => {
    const [project] = await getDb()
      .insert(projects)
      .values({ name: body.name, siteUrl: projectSite(body.siteUrl) })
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
