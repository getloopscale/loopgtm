import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../db'
import { CampaignError } from '../../../../influencers/rules'
import { updateCampaign } from '../../../../influencers/store'
import { editProject } from '../../../../panel/policy'

/** Records a step a person took: agreed, published with the post address, paid, or dropped. */
export const PATCH = route()
  .policy(editProject)
  .params(z.object({ id: z.uuid(), campaignId: z.uuid() }))
  .body(
    z.object({
      state: z.enum(['brief', 'agreed', 'published', 'paid', 'dropped']).optional(),
      postUrl: z.url().optional(),
      feeUsd: z.number().min(0).max(1_000_000).optional(),
      notes: z.string().max(2000).optional(),
    }),
  )
  .handler(async ({ params, body }) => {
    try {
      return await updateCampaign(getDb(), params.id, params.campaignId, body)
    } catch (error) {
      if (error instanceof CampaignError) {
        return Response.json({ error: 'invalid', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
