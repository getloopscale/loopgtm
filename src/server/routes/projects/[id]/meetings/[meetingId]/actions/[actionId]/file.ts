import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb, type Database } from '../../../../../../../db'
import {
  ActionNotFileableError,
  ActionNotFoundError,
  fileHeldAction,
} from '../../../../../../../meetings/actions'
import { publicOrigin } from '../../../../../../../oauth-state'
import { ownerOnly } from '../../../../../../../panel/policy'

/**
 * The answer to "File" on a held action: 201 with its new card, 200 with the card it already has,
 * 404 for an action that is not this meeting's, and 409 when it cannot get a card.
 */
export async function fileActionResponse(
  db: Database,
  input: { projectId: string; meetingId: string; actionId: string; origin: string; now?: Date },
): Promise<Response> {
  try {
    const filed = await fileHeldAction(db, input)
    return Response.json(filed, { status: filed.created ? 201 : 200 })
  } catch (error) {
    if (error instanceof ActionNotFoundError) {
      return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
    }
    if (error instanceof ActionNotFileableError) {
      return Response.json({ error: 'not_fileable', message: error.message }, { status: 409 })
    }
    throw error
  }
}

/** Files the card of an action the meeting held back. Owner only, as every queue card is. */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), meetingId: z.uuid(), actionId: z.uuid() }))
  .handler(({ params }) =>
    fileActionResponse(getDb(), {
      projectId: params.id,
      meetingId: params.meetingId,
      actionId: params.actionId,
      origin: publicOrigin(process.env),
    }),
  )
  .build()
