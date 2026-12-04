import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { and, eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { videos } from '../../../../db/schema'
import { viewProject } from '../../../../panel/policy'
import { videosDir } from '../../../../video/make'

/** One rendered file of a video, `?ratio=9:16` by default; `&download=1` saves it instead of playing it. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid(), videoId: z.uuid() }))
  .query(
    z.object({
      ratio: z.enum(['9:16', '1:1', '16:9']).default('9:16'),
      download: z.literal('1').optional(),
    }),
  )
  .handler(async ({ params, query }) => {
    const [video] = await getDb()
      .select()
      .from(videos)
      .where(and(eq(videos.id, params.videoId), eq(videos.projectId, params.id)))
    const variant = video?.variants.find((v) => v.ratio === query.ratio)
    if (!video || video.state !== 'ready' || !variant)
      return Response.json({ error: 'not_found' }, { status: 404 })
    const name = `${(video.title ?? 'video').replace(/[^\w -]/g, '').trim() || 'video'} ${variant.file}`
    return new Response(
      Readable.toWeb(createReadStream(join(videosDir(), video.id, variant.file))) as ReadableStream,
      {
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(variant.bytes),
          'cache-control': 'private, max-age=86400',
          ...(query.download ? { 'content-disposition': `attachment; filename="${name}"` } : {}),
        },
      },
    )
  })
  .build()
