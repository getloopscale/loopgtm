import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../../db'
import { ownerOnly } from '../../../../../panel/policy'
import {
  removeWorkspace,
  setWorkspaceChannel,
  slackTokenStore,
} from '../../../../../slack/workspaces'

const params = z.object({ id: z.uuid(), teamId: z.string().regex(/^T[A-Z0-9]+$/) })

/**
 * Sets the one channel the team answers in on this workspace, or null to answer in any channel and
 * in direct messages again. Owner only.
 */
export const PATCH = route()
  .policy(ownerOnly)
  .params(params)
  .body(
    z.object({
      answerChannelId: z
        .string()
        .regex(/^[CG][A-Z0-9]+$/)
        .nullable(),
    }),
  )
  .handler(async ({ params, body }) => {
    const updated = await setWorkspaceChannel(
      getDb(),
      params.id,
      params.teamId,
      body.answerChannelId,
    )
    if (!updated) {
      return Response.json(
        { error: 'not_found', message: `Workspace ${params.teamId} is not linked to this project` },
        { status: 404 },
      )
    }
    return new Response(null, { status: 204 })
  })
  .build()

/**
 * Disconnects a Slack workspace from the project: its token is blanked and nothing answers there any
 * more. The app stays in the workspace until someone removes it in Slack. Owner only.
 */
export const DELETE = route()
  .policy(ownerOnly)
  .params(params)
  .handler(async ({ params }) => {
    const removed = await removeWorkspace(getDb(), slackTokenStore(), params.id, params.teamId)
    if (!removed) {
      return Response.json(
        { error: 'not_found', message: `Workspace ${params.teamId} is not linked to this project` },
        { status: 404 },
      )
    }
    return new Response(null, { status: 204 })
  })
  .build()
