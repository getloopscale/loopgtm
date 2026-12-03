import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../db'
import { signedIn, visibleProjects } from '../panel/policy'
import { calendarItems } from '../queue/store'

/** A calendar view spans at most this long, so one request never reads the whole history. */
const MAX_SPAN_DAYS = 62

/** Every scheduled and published card between `from` and `to`, for the calendar. */
export const GET = route()
  .policy(signedIn)
  .query(
    z
      .object({ from: z.coerce.date(), to: z.coerce.date() })
      .refine((q) => q.to > q.from, 'to must be after from')
      .refine(
        (q) => q.to.getTime() - q.from.getTime() <= MAX_SPAN_DAYS * 86_400_000,
        `a calendar view spans at most ${MAX_SPAN_DAYS} days`,
      ),
  )
  .handler(async ({ query, ctx }) => {
    const items = await calendarItems(getDb(), query.from, query.to)
    const visible = await visibleProjects(ctx.subject)
    return visible ? items.filter((i) => visible.includes(i.projectId)) : items
  })
  .build()
