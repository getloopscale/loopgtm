import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { getDb, type Database } from '../../../../db'
import { readMeeting } from '../../../../meetings/store'
import { viewProject } from '../../../../panel/policy'

/** One meeting, or 404 when it is not one of this project's. */
export async function meetingResponse(
  db: Database,
  projectId: string,
  meetingId: string,
): Promise<Response> {
  const meeting = await readMeeting(db, projectId, meetingId)
  if (!meeting) {
    return Response.json(
      { error: 'not_found', message: `Meeting ${meetingId} is not one of this project's` },
      { status: 404 },
    )
  }
  return Response.json(meeting)
}

/** A meeting as its page shows it: the pack, every turn, and the actions with their state. */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid(), meetingId: z.uuid() }))
  .handler(({ params }) => meetingResponse(getDb(), params.id, params.meetingId))
  .build()
