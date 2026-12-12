import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { brandUploadSchema, type BrandUpload } from '../../../../../shared/brand'
import { InvalidBrandKitError, NoActiveKitError } from '../../../../brand/store'
import { uploadBrandFile, UploadRefusedError, UploadTooLargeError } from '../../../../brand/upload'
import { getDb, type Database } from '../../../../db'
import { projects } from '../../../../db/schema'
import { editProject, memberLogin } from '../../../../panel/policy'
import { projectBrand } from '../brand'

const refusal = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status })

/**
 * Stores an uploaded font or logo as the project's next kit version, active at once, and answers
 * 201 with the project's brand as `GET /api/projects/:id/brand` would. A refusal answers 404 for
 * no such project, 409 for a project with no kit, 413 for a file over its cap and 400 for a file
 * that is not what it claims or does not fit the kit, each with the reason.
 */
export async function uploadResponse(
  db: Database,
  projectId: string,
  upload: BrandUpload,
  author: string,
): Promise<Response> {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) return refusal(404, 'not_found', 'No project with this id')
  try {
    await uploadBrandFile(db, projectId, upload, author)
  } catch (error) {
    if (error instanceof NoActiveKitError) return refusal(409, 'no_kit', error.message)
    if (error instanceof UploadTooLargeError) return refusal(413, 'too_large', error.message)
    if (error instanceof UploadRefusedError || error instanceof InvalidBrandKitError) {
      return refusal(400, 'refused', error.message)
    }
    throw error
  }
  return Response.json(await projectBrand(db, projectId), { status: 201 })
}

/** An editor's own font or logo, which becomes a new kit version at once. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .body(brandUploadSchema)
  .handler(async ({ params, body, ctx }) => {
    const login = memberLogin(ctx.subject)
    return uploadResponse(getDb(), params.id, body, login ? `github:${login}` : 'owner')
  })
  .build()
