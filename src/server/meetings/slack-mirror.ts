/**
 * The same meeting in a Slack thread. A meeting called from a Slack conversation, or one that started
 * on its own and goes to the owner's Slack, opens with a header from the convener; each turn is
 * posted under the bot's own name and face as it is stored; the closing message comes from
 * `deliverMeeting`. The panel stays the full view.
 *
 * The posts are made in this process, not queued: the job worker runs one job at a time and the
 * meeting holds it for minutes, so a queued post would only go out once the meeting ended. Each post
 * is keyed in `meeting_slack_posts` (`meeting:<id>:header`, `meeting:<id>:turn:<turnId>`) and claimed
 * before it is sent, so a second run, or two turns stored at once, never post one twice. A post Slack
 * refuses gives its claim back and is tried again when the next turn is stored; Slack failing never
 * fails the meeting.
 */
import { and, asc, eq, isNull } from 'drizzle-orm'

import { destinationOfPlace } from '../bots/reminders'
import type { RoutineDestination } from '../bots/routine-delivery'
import type { Database } from '../db'
import {
  bots,
  meetingMessages,
  meetingParticipants,
  meetings,
  meetingSlackPosts,
  meetingTurns,
} from '../db/schema'
import type { EngineDeps } from './engine'
import { packBench } from './pack/build'
import { meetingLink } from './actions'
import {
  asSpeaker,
  headerText,
  postsAsBotIn,
  turnText,
  type SlackFact,
  type SlackMeetingPost,
} from './slack-render'
import { loadPack } from './store'

type MeetingRow = typeof meetings.$inferSelect

/** The thread a meeting is mirrored in. */
export type SlackThread = { teamId: string; channelId: string; threadTs: string }

/** One message to post: where, in which thread (none opens a new one), and what. */
export type SlackMirrorPost = SlackMeetingPost & {
  teamId: string
  channelId: string
  threadTs: string | null
}

export type SlackMirrorDeps = {
  /**
   * Posts in a workspace and gives back where the message landed: the conversation's id (a direct
   * message to a user id lands in a `D...` conversation) and the message's timestamp.
   */
  post: (post: SlackMirrorPost) => Promise<{ channelId: string; ts: string }>
  /** Whether the app may post under each bot's name and face (`chat:write.customize`). */
  customize: boolean
  /** The project's Slack destination for an automatic meeting: the owner's direct messages. */
  slack: (projectId: string) => Promise<RoutineDestination | null>
  /** The public address of a bot's face. */
  avatarUrl: (bot: typeof bots.$inferSelect) => string
  /** The panel's address, for the meeting link. */
  origin: string
  log: (line: string) => void
}

/** Origins with nobody in a chat: they are mirrored in the project's Slack destination. */
const AUTOMATIC: readonly MeetingRow['origin']['channel'][] = ['cron', 'week', 'routine']

/** Where a meeting's thread opens: a Slack conversation, maybe a thread of it; null for none. */
async function placeOf(
  meeting: MeetingRow,
  deps: SlackMirrorDeps,
): Promise<{ teamId: string; channelId: string; threadTs: string | null } | null> {
  const { origin } = meeting
  let destination: RoutineDestination | null = null
  if (AUTOMATIC.includes(origin.channel)) destination = await deps.slack(meeting.projectId)
  else if (origin.channel === 'group' && origin.chatKey?.startsWith('slack:')) {
    destination = destinationOfPlace({ channel: 'group', chatKey: origin.chatKey }, null)
  }
  if (destination?.platform !== 'slack') return null
  return {
    teamId: destination.teamId,
    channelId: destination.channelId,
    threadTs: destination.threadTs ?? null,
  }
}

/** Takes a post's key; false when it was taken already, by this run or another. */
async function claim(db: Database, meetingId: string, key: string): Promise<boolean> {
  const taken = await db
    .insert(meetingSlackPosts)
    .values({ key, meetingId })
    .onConflictDoNothing()
    .returning({ key: meetingSlackPosts.key })
  return taken.length > 0
}

function notMirrored(deps: SlackMirrorDeps, meeting: MeetingRow, key: string, error: unknown) {
  deps.log(
    JSON.stringify({
      event: 'meeting_slack_post_failed',
      meetingId: meeting.id,
      projectId: meeting.projectId,
      key,
      message: error instanceof Error ? error.message : String(error),
      retry: 'when the next turn is stored',
    }),
  )
}

/** Posts one keyed message once; true when it is in Slack now or was before. */
async function postOnce(
  db: Database,
  meeting: MeetingRow,
  key: string,
  post: SlackMirrorPost,
  deps: SlackMirrorDeps,
): Promise<{ channelId: string; ts: string } | 'taken' | 'failed'> {
  if (!(await claim(db, meeting.id, key))) return 'taken'
  try {
    const landed = await deps.post(post)
    await db.update(meetingSlackPosts).set({ ts: landed.ts }).where(eq(meetingSlackPosts.key, key))
    return landed
  } catch (error) {
    await db.delete(meetingSlackPosts).where(eq(meetingSlackPosts.key, key))
    notMirrored(deps, meeting, key, error)
    return 'failed'
  }
}

/** The seats of a meeting with the bot rows behind them, for the names and the faces. */
async function speakers(db: Database, meetingId: string, deps: SlackMirrorDeps) {
  const rows = await db
    .select({ seat: meetingParticipants, bot: bots })
    .from(meetingParticipants)
    .leftJoin(bots, eq(bots.id, meetingParticipants.botId))
    .where(eq(meetingParticipants.meetingId, meetingId))
    .orderBy(asc(meetingParticipants.position))
  return rows.map(({ seat, bot }) => ({
    handle: seat.handle,
    name: seat.name,
    role: seat.role,
    iconUrl: bot ? deps.avatarUrl(bot) : null,
  }))
}

/**
 * Opens a meeting's thread with the convener's header, once, and keeps the thread on the meeting.
 * Gives the thread, or null for a meeting that is not mirrored or whose header Slack refused.
 */
export async function openSlackThread(
  db: Database,
  meeting: MeetingRow,
  deps: SlackMirrorDeps,
): Promise<SlackThread | null> {
  if (meeting.slackThread) return meeting.slackThread
  const place = await placeOf(meeting, deps)
  if (!place) return null
  const seats = await speakers(db, meeting.id, deps)
  const convener = seats.find((s) => s.handle === meeting.convener) ?? seats[0]
  const text = headerText({
    agenda: meeting.agenda,
    participants: seats,
    link: meetingLink(deps.origin, meeting.projectId, meeting.id),
  })
  const post = convener
    ? asSpeaker(
        { name: convener.name, iconUrl: convener.iconUrl },
        text,
        deps.customize && postsAsBotIn(place.channelId),
      )
    : { text }
  const landed = await postOnce(
    db,
    meeting,
    `meeting:${meeting.id}:header`,
    { ...place, ...post },
    deps,
  )
  if (landed === 'failed') return null
  if (landed !== 'taken') {
    const thread = {
      teamId: place.teamId,
      channelId: landed.channelId,
      threadTs: place.threadTs ?? landed.ts,
    }
    await db
      .update(meetings)
      .set({ slackThread: thread })
      .where(and(eq(meetings.id, meeting.id), isNull(meetings.slackThread)))
  }
  const [row] = await db
    .select({ slackThread: meetings.slackThread })
    .from(meetings)
    .where(eq(meetings.id, meeting.id))
  return row?.slackThread ?? null
}

/**
 * Posts the turns of a mirrored meeting that are not in its thread yet, in the order they were
 * stored, each under its bot. Stops at the first post Slack refuses, so the thread keeps its order;
 * the next call goes on from there.
 */
export async function mirrorSlackTurns(
  db: Database,
  meetingId: string,
  deps: SlackMirrorDeps,
): Promise<void> {
  const [meeting] = await db.select().from(meetings).where(eq(meetings.id, meetingId))
  if (!meeting) return
  // A header Slack refused at the start is tried again here, before the first turn it would lead.
  const thread = meeting.slackThread ?? (await openSlackThread(db, meeting, deps))
  if (!thread) return
  const [turns, posted, seats, pack, questions] = await Promise.all([
    db
      .select()
      .from(meetingTurns)
      .where(eq(meetingTurns.meetingId, meetingId))
      .orderBy(asc(meetingTurns.createdAt)),
    db
      .select({ key: meetingSlackPosts.key })
      .from(meetingSlackPosts)
      .where(eq(meetingSlackPosts.meetingId, meetingId)),
    speakers(db, meetingId, deps),
    loadPack(db, meetingId),
    db
      .select({ id: meetingMessages.id, text: meetingMessages.text })
      .from(meetingMessages)
      .where(eq(meetingMessages.meetingId, meetingId)),
  ])
  const done = new Set(posted.map((p) => p.key))
  const facts = new Map<string, SlackFact>(pack.facts.map((f) => [f.id, f]))
  const ctx = {
    language: meeting.language,
    bench: packBench(pack.entries),
    facts,
    turns,
    questions: new Map(questions.map((q) => [q.id, q.text])),
  }
  for (const turn of turns) {
    const key = `meeting:${meetingId}:turn:${turn.id}`
    if (done.has(key)) continue
    const text = turnText(turn, ctx)
    if (text === null) continue
    const seat = seats.find((s) => s.handle === turn.handle)
    const speaker = { name: seat?.name ?? `@${turn.handle}`, iconUrl: seat?.iconUrl ?? null }
    const out = await postOnce(
      db,
      meeting,
      key,
      {
        ...thread,
        ...asSpeaker(speaker, text, deps.customize && postsAsBotIn(thread.channelId)),
      },
      deps,
    )
    if (out === 'failed') return
  }
}

/** The mirror as the engine calls it: open the thread at the start, post each turn as stored. */
export function slackMirror(
  db: Database,
  deps: SlackMirrorDeps,
): NonNullable<EngineDeps['mirror']> {
  return {
    open: async (meeting) => {
      await openSlackThread(db, meeting, deps)
    },
    turns: (meetingId) => mirrorSlackTurns(db, meetingId, deps),
  }
}
