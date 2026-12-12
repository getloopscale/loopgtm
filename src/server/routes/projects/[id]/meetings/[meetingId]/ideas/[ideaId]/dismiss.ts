import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb, type Database } from '../../../../../../../db'
import { dismissIdea, IdeaNotFoundError } from '../../../../../../../meetings/owner'
import { ownerOnly } from '../../../../../../../panel/policy'
import { ownerRefusal } from '../../messages'

/** 200 with the ideas dismissed so far, 404 for an idea the meeting does not have, 409 too late. */
export async function dismissIdeaResponse(
  db: Database,
  input: { projectId: string; meetingId: string; ideaId: string },
): Promise<Response> {
  try {
    return Response.json(await dismissIdea(db, input))
  } catch (error) {
    if (error instanceof IdeaNotFoundError) {
      return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
    }
    return ownerRefusal(error)
  }
}

/** The owner takes an idea off the table: the synthesis may not carry it out. */
export const POST = route()
  .policy(ownerOnly)
  .params(
    z.object({
      id: z.uuid(),
      meetingId: z.uuid(),
      ideaId: z.string().regex(/^[a-z][a-z0-9-]{0,40}-\d{1,2}$/),
    }),
  )
  .handler(({ params }) =>
    dismissIdeaResponse(getDb(), {
      projectId: params.id,
      meetingId: params.meetingId,
      ideaId: params.ideaId,
    }),
  )
  .build()
