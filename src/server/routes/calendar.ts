import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../db'
import { ownerOnly } from '../panel/policy'
import { calendarItems } from '../queue/store'

/** A calendar view spans at most this long, so one request never reads the whole history. */
const MAX_SPAN_DAYS = 62

/** Every scheduled and published card between `from` and `to`, for the calendar. */
export const GET = route()
  .policy(ownerOnly)
  .query(
    z
      .object({ from: z.coerce.date(), to: z.coerce.date() })
      .refine((q) => q.to > q.from, 'to must be after from')
      .refine(
        (q) => q.to.getTime() - q.from.getTime() <= MAX_SPAN_DAYS * 86_400_000,
        `a calendar view spans at most ${MAX_SPAN_DAYS} days`,
      ),
  )
  .handler(async ({ query }) => calendarItems(getDb(), query.from, query.to))
  .build()
