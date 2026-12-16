import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { videoScreenUploadSchema } from '../../../../shared/video-screens'
import { getDb } from '../../../db'
import { projects } from '../../../db/schema'
import { editProject, viewProject } from '../../../panel/policy'
import { listScreens, saveScreen, ScreenRefusedError } from '../../../video/screens'

const params = z.object({ id: z.uuid() })

async function exists(projectId: string) {
  const [row] = await getDb()
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
  return Boolean(row)
}

const notFound = () => Response.json({ error: 'not_found' }, { status: 404 })

/** The real screens the project's films use. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) =>
    (await exists(params.id)) ? listScreens(getDb(), params.id) : notFound(),
  )
  .build()

/** Adds a real screen for films, or replaces the one with the same name. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(videoScreenUploadSchema)
  .handler(async ({ params, body }) => {
    if (!(await exists(params.id))) return notFound()
    try {
      return Response.json(await saveScreen(getDb(), params.id, body), { status: 201 })
    } catch (error) {
      if (error instanceof ScreenRefusedError) {
        return Response.json({ error: 'refused', message: error.message }, { status: 400 })
      }
      throw error
    }
  })
  .build()
