import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { ownerMessageBody } from '../../../../../../shared/meetings'
import { getDb, type Database } from '../../../../../db'
import { answerNow } from '../../../../../meetings/answer-now'
import {
  MeetingNotOpenError,
  OwnerLimitError,
  OwnerMeetingNotFoundError,
  postOwnerMessage,
} from '../../../../../meetings/owner'
import { ownerOnly } from '../../../../../panel/policy'

/** A refusal of the owner's meeting actions, by the error that caused it; anything else goes up. */
export function ownerRefusal(error: unknown): Response {
  if (error instanceof OwnerMeetingNotFoundError) {
    return Response.json({ error: 'not_found', message: error.message }, { status: 404 })
  }
  if (error instanceof MeetingNotOpenError) {
    return Response.json(
      { error: 'meeting_not_open', message: error.message, state: error.state },
      { status: 409 },
    )
  }
  if (error instanceof OwnerLimitError) {
    return Response.json({ error: 'owner_limit', message: error.message }, { status: 429 })
  }
  throw error
}

/**
 * The answer to a message the owner sends to a meeting: 201 with the message and the questions
 * left, 409 once the meeting is over, 429 past the questions or messages one meeting takes, 404 for
 * a meeting of another project. A question is handed to `onQuestion` after it is stored.
 */
export async function ownerMessageResponse(
  db: Database,
  input: { projectId: string; meetingId: string; text: string },
  onQuestion: (messageId: string) => void,
): Promise<Response> {
  try {
    const { message, questionsLeft } = await postOwnerMessage(db, input)
    if (message.mentions.length > 0) onQuestion(message.id)
    return Response.json(
      {
        id: message.id,
        text: message.text,
        mentions: message.mentions,
        createdAt: message.createdAt.toISOString(),
        questionsLeft,
      },
      { status: 201 },
    )
  } catch (error) {
    return ownerRefusal(error)
  }
}

/**
 * The owner writes to the bots while they meet. Every later turn reads it; an @handle asks that bot,
 * which answers at once without holding the meeting.
 */
export const POST = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid(), meetingId: z.uuid() }))
  .body(ownerMessageBody)
  .handler(({ params, body, ctx }) =>
    ownerMessageResponse(
      getDb(),
      { projectId: params.id, meetingId: params.meetingId, text: body.text },
      (messageId) => {
        ctx.queue.enqueue(
          'meeting-answer',
          { messageId, projectId: params.id },
          { idempotencyKey: `meeting-answer:${messageId}` },
        )
        answerNow(messageId, params.id)
      },
    ),
  )
  .build()
