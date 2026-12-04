import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { AGENTS } from '../../../automations/agents'
import { AutomationError, listAutomations, saveAutomation } from '../../../automations/store'
import { getDb } from '../../../db'
import { ownerOnly, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The project's automations with their latest runs, and the agents an automation can run. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({
    agents: Object.entries(AGENTS).map(([name, spec]) => ({
      name,
      label: spec.label,
      channels: spec.channels,
    })),
    automations: await listAutomations(getDb(), params.id),
  }))
  .build()

/** Creates or changes the automation of one agent and channel. */
export const PUT = route()
  .policy(ownerOnly)
  .params(params)
  .body(
    z.object({
      agent: z.string().min(1).max(60),
      channel: z.string().min(1).max(60),
      schedule: z.string().trim().min(1).max(100).nullable(),
      timezone: z.string().min(1).max(60).default('UTC'),
      publishWithoutApproval: z.boolean().default(false),
      enabled: z.boolean().default(true),
    }),
  )
  .handler(async ({ params, body }) => {
    try {
      return await saveAutomation(getDb(), { ...body, projectId: params.id })
    } catch (error) {
      if (error instanceof AutomationError) {
        return Response.json({ error: 'invalid', message: error.message }, { status: 422 })
      }
      throw error
    }
  })
  .build()
