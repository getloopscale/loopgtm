import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../db'
import { readImage } from '../../images/library'
import { signedIn, visibleProjects } from '../../panel/policy'

/** One image of the library, for the panel. A published image is served by the site it went to. */
export const GET = route()
  .policy(signedIn)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params, ctx }) => {
    const image = await readImage(getDb(), params.id)
    const visible = await visibleProjects(ctx.subject)
    if (!image || (visible && !visible.includes(image.row.projectId)))
      return Response.json({ error: 'not_found' }, { status: 404 })
    return new Response(new Uint8Array(image.file), {
      headers: { 'content-type': image.row.mimeType, 'cache-control': 'private, max-age=86400' },
    })
  })
  .build()
