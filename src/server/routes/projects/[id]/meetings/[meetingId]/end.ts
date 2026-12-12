import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb, type Database } from '../../../../../db'
import { endMeeting } from '../../../../../meetings/owner'
import { ownerOnly } from '../../../../../panel/policy'
import { ownerRefusal } from './messages'

/** 202 once the meeting will skip to its synthesis, 409 when it is already over. */
export async function endMeetingResponse(
  db: Database,
  input: { projectId: string; meetingId: string },
): Promise<Response> {
  try {
    return Response.json(await endMeeting(db, input), { status: 202 })
  } catch (error) {
    return ownerRefusal(error)
  }
}

/** The owner ends the meeting now: the rounds not started are skipped and the convener closes it. */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), meetingId: z.uuid() }))
  .handler(({ params }) =>
    endMeetingResponse(getDb(), { projectId: params.id, meetingId: params.meetingId }),
  )
  .build()
