import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { CampaignError } from '../../../influencers/rules'
import { addCampaign, listCampaigns } from '../../../influencers/store'
import { editProject, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => listCampaigns(getDb(), params.id))
  .build()

/** Starts a campaign with a creator on the list. A person writes to the creator, outside LoopGTM. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(z.object({ creatorId: z.uuid(), brief: z.string().trim().min(5).max(2000) }))
  .handler(async ({ params, body }) => {
    try {
      return await addCampaign(getDb(), { projectId: params.id, ...body })
    } catch (error) {
      if (error instanceof CampaignError) {
        return Response.json({ error: 'invalid', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
