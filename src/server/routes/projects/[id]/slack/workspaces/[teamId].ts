import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb } from '../../../../../db'
import { ownerOnly } from '../../../../../panel/policy'
import { postToChannel, slackRefusal } from '../../../../../slack/owner'
import {
  listWorkspaces,
  removeWorkspace,
  setWorkspaceChannels,
  slackTokenStore,
} from '../../../../../slack/workspaces'

/** The first message of the publishing channel, which also proves the app can post there. */
const PUBLISHING_STARTS =
  'Posts waiting for approval and new articles come to this channel from now on. Only the owner can publish or skip them.'

const params = z.object({ id: z.uuid(), teamId: z.string().regex(/^T[A-Z0-9]+$/) })

const channelId = z
  .string()
  .regex(/^[CG][A-Z0-9]+$/)
  .nullable()

/**
 * Sets the one channel the team answers in on this workspace (null to answer anywhere again), the
 * channel its publications go to (null for the owner's direct messages), or both. The publishing
 * channel gets a first message, so a channel the app was not invited to is refused here. Owner only.
 */
export const PATCH = route()
  .policy(ownerOnly)
  .params(params)
  .body(
    z
      .object({ answerChannelId: channelId, publishChannelId: channelId })
      .partial()
      .refine((body) => Object.keys(body).length > 0, 'Name at least one channel'),
  )
  .handler(async ({ params, body }) => {
    const linked = (await listWorkspaces(getDb(), params.id)).some(
      (w) => w.teamId === params.teamId,
    )
    if (!linked) {
      return Response.json(
        { error: 'not_found', message: `Workspace ${params.teamId} is not linked to this project` },
        { status: 404 },
      )
    }
    if (body.publishChannelId) {
      try {
        await postToChannel(params.teamId, body.publishChannelId, { text: PUBLISHING_STARTS })
      } catch (error) {
        const code = slackRefusal(error)
        if (code === null) throw error
        return Response.json(
          {
            error: 'channel_refused',
            message: `Slack refused that channel (${code}). Invite @LoopGTM to it with /invite, then save again.`,
          },
          { status: 422 },
        )
      }
    }
    await setWorkspaceChannels(getDb(), params.id, params.teamId, body)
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
