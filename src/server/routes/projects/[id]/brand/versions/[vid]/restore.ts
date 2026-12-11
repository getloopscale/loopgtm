import { route } from 'loopzero/server/define'
import { z } from 'zod'

import type { BrandView } from '../../../../../../../shared/brand'
import { BrandVersionError, restore } from '../../../../../../brand/store'
import { getDb, type Database } from '../../../../../../db'
import { editProject, memberLogin } from '../../../../../../panel/policy'
import { projectBrand } from '../../../brand'

/**
 * Copies an old version's kit into the project's next version, makes it the active kit, and
 * answers the project's brand as `GET /api/projects/:id/brand` would.
 */
export async function restoreVersion(
  db: Database,
  projectId: string,
  versionId: string,
  author: string,
): Promise<BrandView> {
  await restore(db, projectId, versionId, author)
  const view = await projectBrand(db, projectId)
  if (!view) throw new BrandVersionError(`Project ${projectId} vanished during the restore`)
  return view
}

/** Restores a version of the project's kit at once, because an editor of the project asked. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), vid: z.uuid() }))
  .handler(async ({ params, ctx }) => {
    const login = memberLogin(ctx.subject)
    try {
      return await restoreVersion(
        getDb(),
        params.id,
        params.vid,
        login ? `github:${login}` : 'owner',
      )
    } catch (error) {
      if (error instanceof BrandVersionError) {
        return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
      }
      throw error
    }
  })
  .build()
