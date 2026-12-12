import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { startMeetingBody, type StartMeetingBody } from '../../../../shared/meetings'
import { getDb, type Database } from '../../../db'
import { jobBackend } from '../../../db/job-backend'
import { listMeetings } from '../../../meetings/store'
import {
  AgendaPreconditionError,
  MeetingActiveError,
  MeetingCapError,
  MeetingProjectNotFoundError,
  startMeeting,
} from '../../../meetings/start'
import { ownerOnly, viewProject } from '../../../panel/policy'

const params = z.object({ id: z.uuid() })

/**
 * The answer to "Call a meeting": 202 with the queued meeting, 409 with the meeting in progress,
 * 429 past the day's cap with when it resets, 422 when the agenda cannot seat its bots, 404 for a
 * project that does not exist. Any other error goes up.
 */
export async function startMeetingResponse(
  db: Database,
  projectId: string,
  body: StartMeetingBody,
  enqueue: (meetingId: string) => Promise<unknown>,
): Promise<Response> {
  try {
    const meeting = await startMeeting(
      db,
      {
        projectId,
        ...body,
        trigger: 'owner',
        requestedBy: 'owner',
        origin: { channel: 'panel', chatKey: null },
      },
      enqueue,
    )
    return Response.json(meeting, { status: 202 })
  } catch (error) {
    if (error instanceof MeetingActiveError) {
      return Response.json(
        { error: 'meeting_active', message: error.message, meetingId: error.meetingId },
        { status: 409 },
      )
    }
    if (error instanceof MeetingCapError) {
      return Response.json(
        { error: 'meeting_cap', message: error.message, resetsAt: error.resetsAt.toISOString() },
        { status: 429 },
      )
    }
    if (error instanceof AgendaPreconditionError) {
      return Response.json(
        { error: 'agenda_precondition', message: error.message },
        { status: 422 },
      )
    }
    if (error instanceof MeetingProjectNotFoundError) {
      return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
    }
    throw error
  }
}

/** The project's meetings, newest first. */
export const GET = route()
  .policy(viewProject)
  .params(params)
  .handler(async ({ params }) => listMeetings(getDb(), params.id))
  .build()

/**
 * Calls a meeting of bots; it runs in the background and the meeting page follows it. Owner only,
 * like "Run the week": every turn calls a model on the owner's subscription.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(params)
  .body(startMeetingBody)
  .handler(({ params, body }) =>
    startMeetingResponse(getDb(), params.id, body, (meetingId) =>
      jobBackend().enqueue({
        name: 'meeting-run',
        input: { meetingId, projectId: params.id },
      }),
    ),
  )
  .build()
