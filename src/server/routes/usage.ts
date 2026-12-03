import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../db'
import { ownerOnly } from '../panel/policy'
import { monthlyUsage } from '../usage/ledger'

/** Each agent's model and paid API calls in a month (UTC), across every project. */
export const GET = route()
  .policy(ownerOnly)
  .query(
    z.object({
      month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional(),
    }),
  )
  .handler(async ({ query }) => {
    const month = query.month ?? new Date().toISOString().slice(0, 7)
    return { month, agents: await monthlyUsage(getDb(), { month }) }
  })
  .build()
