import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { jobBackend } from '../../../db/job-backend'
import { editProject, viewProject } from '../../../panel/policy'
import { listVideos, queueVideoVersions } from '../../../video/make'

/** The project's short videos, newest first, with the state of each and its rendered files. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }) =>
    (await listVideos(getDb(), params.id)).map((v) => ({
      id: v.id,
      state: v.state,
      topic: v.topic,
      language: v.language,
      title: v.title,
      persona: v.persona,
      brief: v.brief,
      error: v.error,
      ratios: v.variants.map((x) => x.ratio),
      createdAt: v.createdAt.toISOString(),
    })),
  )
  .build()

/** Asks the video agent for a new video, one version per language; each renders in the background. */
export const POST = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid() }))
  .body(z.object({ topic: z.string().trim().min(3).max(300).optional() }))
  .handler(async ({ params, body }) => {
    const made = await queueVideoVersions(
      getDb(),
      { projectId: params.id, topic: body.topic },
      async (videoId) => {
        await jobBackend().enqueue({ name: 'make-video', input: { videoId } })
      },
    )
    return { videos: made.map((v) => ({ id: v.id, state: v.state, language: v.language })) }
  })
  .build()
