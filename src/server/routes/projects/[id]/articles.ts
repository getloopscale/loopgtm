import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { editProject, viewProject } from '../../../panel/policy'
import { articleIdeas, listArticles, queueArticle } from '../../../writer/run'

const params = z.object({ id: z.uuid() })

/** The content strategy's ideas and the articles written so far. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({
    ideas: await articleIdeas(getDb(), params.id),
    articles: await listArticles(getDb(), params.id),
  }))
  .build()

/** Writes an article on a topic, usually an idea of the content strategy. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(
    z.object({
      topic: z.string().trim().min(5).max(500),
      plan: z.string().trim().max(1000).nullish(),
    }),
  )
  .handler(async ({ params, body, ctx }) => {
    const row = await queueArticle(getDb(), { projectId: params.id, ...body }, (articleId) => {
      ctx.queue.enqueue('write-article', { articleId })
    })
    return Response.json(row, { status: 202 })
  })
  .build()
