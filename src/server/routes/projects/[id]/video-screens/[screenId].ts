import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { editProject, viewProject } from '../../../../panel/policy'
import { deleteScreen, readScreen } from '../../../../video/screens'

const params = z.object({ id: z.uuid(), screenId: z.uuid() })
const notFound = () => Response.json({ error: 'not_found' }, { status: 404 })

/** The screen image itself, for the panel's preview. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => {
    const screen = await readScreen(getDb(), params.id, params.screenId)
    if (!screen) return notFound()
    return new Response(new Uint8Array(screen.bytes), {
      headers: { 'content-type': screen.mimeType, 'cache-control': 'private, max-age=300' },
    })
  })
  .build()

/** Takes a screen out of the films. */
export const DELETE = route()
  .policy(editProject)
  .params(params)
  .handler(async ({ params }) =>
    (await deleteScreen(getDb(), params.id, params.screenId)) ? { deleted: true } : notFound(),
  )
  .build()
