import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { avatarPng, readAvatarFile } from '../../bots/avatar'

/**
 * `GET /api/avatars/<shape>-<color>-<0|1>.png`: a teammate's face, which Slack fetches to show
 * beside its messages. Public because Slack cannot sign in; the address names a face, never a bot.
 */
export const GET = route()
  .policy('public')
  .params(z.object({ file: z.string().max(40) }))
  .handler(async ({ params }) => {
    const face = readAvatarFile(params.file)
    if (!face) return Response.json({ error: 'not_found' }, { status: 404 })
    return new Response(Buffer.from(await avatarPng(face)), {
      headers: {
        'content-type': 'image/png',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    })
  })
  .build()
