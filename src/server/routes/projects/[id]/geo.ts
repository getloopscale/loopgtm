import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../db'
import { configuredEngines } from '../../../geo/engines'
import { addPrompts, geoHistory, readProfile, saveProfile } from '../../../geo/store'
import { editProject, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/** The prompts with their answer history, the brand profile and the engines that will be asked. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => ({
    engines: configuredEngines().map(({ name, label }) => ({ name, label })),
    profile: (await readProfile(getDb(), params.id)) ?? null,
    prompts: await geoHistory(getDb(), params.id),
  }))
  .build()

/** Adds prompts to the list. */
export const POST = route()
  .policy(editProject)
  .params(params)
  .body(z.object({ prompts: z.array(z.string().trim().min(3).max(500)).min(1).max(50) }))
  .handler(async ({ params, body }) => addPrompts(getDb(), params.id, body.prompts))
  .build()

/** Sets how the brand and its competitors are recognised in an answer. */
export const PUT = route()
  .policy(editProject)
  .params(params)
  .body(
    z.object({
      brandTerms: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
      competitors: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(80),
            domain: z.string().trim().min(3).max(200),
          }),
        )
        .max(50),
    }),
  )
  .handler(async ({ params, body }) => {
    await saveProfile(getDb(), params.id, body)
    return readProfile(getDb(), params.id)
  })
  .build()
