import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { addCheckedFeed, newsView, NotAFeedError } from '../../../news/store'
import { editProject, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The stories of the week on the project's topics, and the sources they are read from. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => newsView(getDb(), params.id))
  .build()

/** Adds an RSS or Atom feed, read once first so a wrong address is refused now. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(z.object({ feed: z.url({ protocol: /^https?$/ }).max(2000) }))
  .handler(async ({ params, body }) => {
    try {
      return await addCheckedFeed(getDb(), params.id, body.feed)
    } catch (error) {
      if (error instanceof NotAFeedError) {
        return Response.json({ error: 'invalid', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
