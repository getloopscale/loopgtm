/**
 * The owner's replies in a meeting's Slack thread feed the meeting, as the panel's messages do: the
 * same function stores them, with the same limits, @questions and question cap. A reply from anyone
 * else is left out of the meeting. Once the meeting is over, the thread is a team chat again.
 */
import { and, inArray, sql } from 'drizzle-orm'

import { ACTIVE_MEETING_STATES, OWNER_MESSAGE_MAX, ownerMessageBody } from '../../shared/meetings'
import type { Database } from '../db'
import { meetings } from '../db/schema'
import { MeetingNotOpenError, OwnerLimitError, postOwnerMessage } from './owner'

/** A Slack message as the meeting reads it. */
export type SlackReply = {
  teamId: string
  channelId: string
  threadTs: string | null
  ts: string
  userId: string
  /** The text with the mention of the app taken out. */
  text: string
}

export type SlackReplyDeps = {
  /** The owner's Slack user id; null when it is not set, and then no reply feeds a meeting. */
  ownerId: string | null
  /**
   * Starts the answer of a question the reply asked, by the stored message. Called again for a
   * repeated delivery, so it must start one answer per message however often it is called.
   */
  onQuestion: (messageId: string, projectId: string) => Promise<void>
  /** Answers in the meeting's thread, as the app, when the reply could not be taken. */
  say: (text: string) => Promise<void>
  log: (line: string) => void
}

/** `meeting` when the reply belongs to an active meeting's thread, whatever was done with it. */
export type SlackReplyOutcome = 'meeting' | 'not_meeting'

/** The active meeting mirrored in a Slack thread, or undefined. */
async function activeMeetingOf(db: Database, reply: SlackReply) {
  if (!reply.threadTs) return undefined
  const [meeting] = await db
    .select({ id: meetings.id, projectId: meetings.projectId })
    .from(meetings)
    .where(
      and(
        sql`${meetings.slackThread}->>'teamId' = ${reply.teamId}`,
        sql`${meetings.slackThread}->>'channelId' = ${reply.channelId}`,
        sql`${meetings.slackThread}->>'threadTs' = ${reply.threadTs}`,
        inArray(meetings.state, [...ACTIVE_MEETING_STATES]),
      ),
    )
    .limit(1)
  return meeting
}

/**
 * Hands a Slack reply to the meeting its thread mirrors. The owner's reply is stored as an owner
 * message, keyed by the Slack message so a repeated delivery stores nothing new; one that names a
 * bot by @handle starts its answer, which the mirror posts in the thread. A refusal (past the
 * questions or messages a meeting takes, too long) is told in the thread. Anyone else's reply is
 * logged and left out. `not_meeting` when the thread mirrors no active meeting.
 */
export async function routeSlackReply(
  db: Database,
  reply: SlackReply,
  deps: SlackReplyDeps,
): Promise<SlackReplyOutcome> {
  const meeting = await activeMeetingOf(db, reply)
  if (!meeting) return 'not_meeting'
  if (deps.ownerId === null || reply.userId !== deps.ownerId) {
    deps.log(
      JSON.stringify({
        event: 'meeting_slack_reply_ignored',
        meetingId: meeting.id,
        projectId: meeting.projectId,
        userId: reply.userId,
        reason: deps.ownerId === null ? 'no_owner_set' : 'not_the_owner',
      }),
    )
    return 'meeting'
  }
  const body = ownerMessageBody.safeParse({ text: reply.text })
  if (!body.success) {
    if (reply.text.trim()) {
      await deps.say(
        `That message is too long for the meeting. Keep it under ${OWNER_MESSAGE_MAX} characters, please.`,
      )
    }
    return 'meeting'
  }
  try {
    const { message } = await postOwnerMessage(db, {
      projectId: meeting.projectId,
      meetingId: meeting.id,
      text: body.data.text,
      sourceKey: `slack:${reply.ts}`,
    })
    // A repeated delivery asks again: the answer is keyed by the message, so it still runs once.
    if (message.mentions.length > 0) await deps.onQuestion(message.id, meeting.projectId)
    return 'meeting'
  } catch (error) {
    if (error instanceof OwnerLimitError) {
      await deps.say(`Sorry, I cannot take that one. ${error.message}`)
      return 'meeting'
    }
    // The meeting ended between the lookup and the write: the thread is a team chat again.
    if (error instanceof MeetingNotOpenError) return 'not_meeting'
    throw error
  }
}
