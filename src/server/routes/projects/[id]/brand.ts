import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import type { BrandVersionView, BrandView } from '../../../../shared/brand'
import { listVersions, type BrandVersion } from '../../../brand/store'
import { getDb, type Database } from '../../../db'
import { projects } from '../../../db/schema'
import { viewProject } from '../../../panel/policy'

const PARAMS = z.object({ id: z.uuid() })

function versionView(row: BrandVersion): BrandVersionView {
  return {
    id: row.id,
    number: row.number,
    state: row.state,
    origin: row.origin,
    summary: row.summary,
    author: row.author,
    baseVersionId: row.baseVersionId,
    restoredFromId: row.restoredFromId,
    createdAt: row.createdAt.toISOString(),
    activatedAt: row.activatedAt?.toISOString() ?? null,
  }
}

/** The project's active kit and its version history, or undefined when there is no such project. */
export async function projectBrand(
  db: Database,
  projectId: string,
): Promise<BrandView | undefined> {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) return undefined
  const versions = await listVersions(db, projectId)
  const active = versions.find((v) => v.state === 'active')
  return {
    active: active ? { ...versionView(active), kit: active.kit } : null,
    versions: versions.map(versionView),
  }
}

/** The active brand kit of a project and every version of it, newest first. */
export const GET = route()
  .policy(viewProject)
  .params(PARAMS)
  .handler(async ({ params }) => {
    const view = await projectBrand(getDb(), params.id)
    return (
      view ??
      Response.json({ error: 'not_found', message: 'No project with this id' }, { status: 404 })
    )
  })
  .build()
