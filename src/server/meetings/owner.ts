/**
 * What the owner does in a meeting while it runs: write to the table, ask a bot by @handle, dismiss
 * an idea, and end the meeting. None of it waits for the bots. A message is stored at once and every
 * later call reads it; the engine reads a dismissal and an end at its next checkpoint.
 */
import { and, count, eq, inArray, sql } from 'drizzle-orm'

import { ACTIVE_MEETING_STATES, mentionsIn, type MeetingState } from '../../shared/meetings'
import type { Database } from '../db'
import { meetingMessages, meetingParticipants, meetings, meetingTurns } from '../db/schema'
import { MAX_OWNER_MESSAGES, MAX_OWNER_QUESTIONS } from './caps'
import { ideasOf } from './turns'

/** The meeting is not one of this project's. */
export class OwnerMeetingNotFoundError extends Error {
  constructor(meetingId: string) {
    super(`Meeting ${meetingId} is not one of this project's`)
    this.name = 'OwnerMeetingNotFoundError'
  }
}

/** The meeting is over, or past the point where this can change it. */
export class MeetingNotOpenError extends Error {
  constructor(
    meetingId: string,
    readonly state: MeetingState,
    what: string,
  ) {
    super(`Meeting ${meetingId} is ${state}: ${what}`)
    this.name = 'MeetingNotOpenError'
  }
}

/** The owner asked as many questions as one meeting allows, or wrote as many messages. */
export class OwnerLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OwnerLimitError'
  }
}

/** The idea is not one the meeting has. */
export class IdeaNotFoundError extends Error {
  constructor(meetingId: string, ideaId: string, ideas: readonly string[]) {
    super(
      `Meeting ${meetingId} has no idea ${ideaId}. Its ideas: ${ideas.join(', ') || 'none yet'}.`,
    )
    this.name = 'IdeaNotFoundError'
  }
}

const isActive = (state: MeetingState) => ACTIVE_MEETING_STATES.includes(state)

/**
 * Stores what the owner wrote. A message that names a participant by @handle is a question: it
 * takes one of the owner's questions, and the first participant it names answers it. The row lock
 * makes two messages sent at once count their questions one after the other.
 */
export async function postOwnerMessage(
  db: Database,
  input: {
    projectId: string
    meetingId: string
    text: string
    /**
     * The chat message it came from, such as `slack:<ts>`: a second call with the same key gives
     * back the stored message, marked `duplicate`, and counts nothing.
     */
    sourceKey?: string
  },
) {
  return db.transaction(async (tx) => {
    const [meeting] = await tx
      .select()
      .from(meetings)
      .where(and(eq(meetings.id, input.meetingId), eq(meetings.projectId, input.projectId)))
      .for('update')
    if (!meeting) throw new OwnerMeetingNotFoundError(input.meetingId)
    if (input.sourceKey !== undefined) {
      const [stored] = await tx
        .select()
        .from(meetingMessages)
        .where(
          and(
            eq(meetingMessages.meetingId, meeting.id),
            eq(meetingMessages.sourceKey, input.sourceKey),
          ),
        )
      if (stored) {
        return {
          message: stored,
          questionsLeft: MAX_OWNER_QUESTIONS - meeting.questionsUsed,
          duplicate: true,
        }
      }
    }
    if (!isActive(meeting.state)) {
      throw new MeetingNotOpenError(
        meeting.id,
        meeting.state,
        'the bots have left the table, so a message would reach no one.',
      )
    }
    const [written] = await tx
      .select({ n: count() })
      .from(meetingMessages)
      .where(eq(meetingMessages.meetingId, meeting.id))
    if ((written?.n ?? 0) >= MAX_OWNER_MESSAGES) {
      throw new OwnerLimitError(
        `This meeting already has ${MAX_OWNER_MESSAGES} messages from you, the most one meeting takes.`,
      )
    }
    const seats = await tx
      .select({ handle: meetingParticipants.handle })
      .from(meetingParticipants)
      .where(eq(meetingParticipants.meetingId, meeting.id))
    const mentions = mentionsIn(
      input.text,
      seats.map((s) => s.handle),
    )
    if (mentions.length > 0) {
      if (meeting.questionsUsed >= MAX_OWNER_QUESTIONS) {
        throw new OwnerLimitError(
          `You asked the bots ${MAX_OWNER_QUESTIONS} questions in this meeting, the most one meeting allows. Write without an @handle and every bot still reads it.`,
        )
      }
      await tx
        .update(meetings)
        .set({ questionsUsed: sql`${meetings.questionsUsed} + 1`, updatedAt: new Date() })
        .where(eq(meetings.id, meeting.id))
    }
    const [message] = await tx
      .insert(meetingMessages)
      .values({ meetingId: meeting.id, text: input.text, mentions, sourceKey: input.sourceKey })
      .returning()
    return {
      message: message!,
      questionsLeft: MAX_OWNER_QUESTIONS - meeting.questionsUsed - (mentions.length > 0 ? 1 : 0),
      duplicate: false,
    }
  })
}

/**
 * Takes an idea off the table: the synthesis is told not to use it, and refuses an action that
 * rests only on it. Allowed until the synthesis starts, which is checked in the same update the
 * engine races with.
 */
export async function dismissIdea(
  db: Database,
  input: { projectId: string; meetingId: string; ideaId: string },
): Promise<{ dismissed: string[] }> {
  const [meeting] = await db
    .select()
    .from(meetings)
    .where(and(eq(meetings.id, input.meetingId), eq(meetings.projectId, input.projectId)))
  if (!meeting) throw new OwnerMeetingNotFoundError(input.meetingId)
  const turns = await db.select().from(meetingTurns).where(eq(meetingTurns.meetingId, meeting.id))
  const ideas = ideasOf(turns).map((i) => i.id)
  if (!ideas.includes(input.ideaId)) {
    throw new IdeaNotFoundError(meeting.id, input.ideaId, ideas)
  }
  const [row] = await db
    .update(meetings)
    .set({
      dismissedIdeas: sql`case when ${meetings.dismissedIdeas} ? ${input.ideaId} then ${meetings.dismissedIdeas} else ${meetings.dismissedIdeas} || ${JSON.stringify([input.ideaId])}::jsonb end`,
      updatedAt: new Date(),
    })
    .where(
      and(eq(meetings.id, meeting.id), inArray(meetings.state, ['queued', 'preparing', 'running'])),
    )
    .returning({ dismissed: meetings.dismissedIdeas })
  if (!row) {
    const [now] = await db
      .select({ state: meetings.state })
      .from(meetings)
      .where(eq(meetings.id, meeting.id))
    throw new MeetingNotOpenError(
      meeting.id,
      now?.state ?? meeting.state,
      'the synthesis has started or the meeting is over, so its ideas can no longer be dismissed.',
    )
  }
  return { dismissed: row.dismissed }
}

/**
 * Asks the meeting to end: at its next checkpoint the engine skips the rounds not started and goes
 * to the synthesis, which still has to close with an action. Asking twice is the same as once.
 */
export async function endMeeting(
  db: Database,
  input: { projectId: string; meetingId: string },
): Promise<{ endRequestedAt: string }> {
  const [row] = await db
    .update(meetings)
    .set({
      endRequestedAt: sql`coalesce(${meetings.endRequestedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(meetings.id, input.meetingId),
        eq(meetings.projectId, input.projectId),
        inArray(meetings.state, [...ACTIVE_MEETING_STATES]),
      ),
    )
    .returning({ endRequestedAt: meetings.endRequestedAt })
  if (row?.endRequestedAt) return { endRequestedAt: row.endRequestedAt.toISOString() }
  const [meeting] = await db
    .select({ state: meetings.state })
    .from(meetings)
    .where(and(eq(meetings.id, input.meetingId), eq(meetings.projectId, input.projectId)))
  if (!meeting) throw new OwnerMeetingNotFoundError(input.meetingId)
  throw new MeetingNotOpenError(input.meetingId, meeting.state, 'it has already ended.')
}
