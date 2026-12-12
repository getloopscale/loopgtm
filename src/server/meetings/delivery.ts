/**
 * Where a meeting's end is told outside the panel. An owner who called it from a chat gets the
 * summary in that thread or topic; a meeting that started on its own (the daily diagnosis, Run
 * the week, a routine) goes to the project's Slack, where the approval cards go. Delivery goes
 * through the routines' outbox, keyed by the meeting, so a job run again sends nothing twice.
 */
import { and, asc, eq } from 'drizzle-orm'

import { AGENDA_NAMES } from '../../shared/meetings'
import { resolveAnswer } from '../analysis/citations'
import { destinationOfPlace } from '../bots/reminders'
import {
  deliveryRequests,
  type RoutineDestination,
  type RoutineOutbox,
} from '../bots/routine-delivery'
import type { Database } from '../db'
import { meetingActions, meetingParticipants, meetings, slackWorkspaces } from '../db/schema'
import { meetingLink } from './actions'
import { packBench } from './pack/build'
import { loadPack, written } from './store'

type MeetingRow = typeof meetings.$inferSelect

export type MeetingDeliveryDeps = {
  outbox: RoutineOutbox
  /** The owner's private Telegram chat, for a meeting called there; null when not set. */
  ownerChatId: number | null
  /** The project's Slack destination, the one its approval cards go to; null when it has none. */
  slack: (projectId: string) => Promise<RoutineDestination | null>
  /** The panel's address, for the meeting link. */
  origin: string
  /** Where a summary that goes nowhere is written down, one line each. */
  log: (line: string) => void
}

/** Origins with nobody in a chat to answer: their summary goes to the project's Slack. */
const AUTOMATIC: readonly MeetingRow['origin']['channel'][] = ['cron', 'week', 'routine']

/**
 * The project's Slack destination for the owner: the direct messages of the first workspace linked
 * to the project, as the approval cards use. Null without a workspace or without the owner's id.
 */
export async function projectSlackDestination(
  db: Database,
  projectId: string,
  ownerUserId: string | null,
): Promise<RoutineDestination | null> {
  if (!ownerUserId) return null
  const [workspace] = await db
    .select({ teamId: slackWorkspaces.teamId })
    .from(slackWorkspaces)
    .where(eq(slackWorkspaces.projectId, projectId))
    .orderBy(asc(slackWorkspaces.installedAt))
    .limit(1)
  return workspace ? { platform: 'slack', teamId: workspace.teamId, channelId: ownerUserId } : null
}

function notDelivered(deps: MeetingDeliveryDeps, meeting: MeetingRow, reason: string) {
  deps.log(
    JSON.stringify({
      event: 'meeting_summary_not_delivered',
      meetingId: meeting.id,
      projectId: meeting.projectId,
      channel: meeting.origin.channel,
      reason,
    }),
  )
}

/** Where the end of a meeting goes, or null when it stays on the panel. */
async function destinationOf(
  meeting: MeetingRow,
  deps: MeetingDeliveryDeps,
): Promise<RoutineDestination | null> {
  const { origin } = meeting
  if (origin.chatKey?.startsWith('discord:')) {
    notDelivered(deps, meeting, 'discord')
    return null
  }
  if (AUTOMATIC.includes(origin.channel)) {
    const slack = await deps.slack(meeting.projectId)
    if (!slack) notDelivered(deps, meeting, 'no_slack_destination')
    return slack
  }
  if (origin.channel === 'telegram' || origin.channel === 'group') {
    return destinationOfPlace(
      { channel: origin.channel, chatKey: origin.chatKey },
      deps.ownerChatId,
    )
  }
  return null
}

/** The closed meeting in words: what was resolved, each action, and where to approve them. */
async function summaryText(db: Database, meeting: MeetingRow): Promise<string> {
  const pack = await loadPack(db, meeting.id)
  const summary = meeting.summaryTemplate
    ? resolveAnswer(meeting.summaryTemplate, packBench(pack.entries), meeting.language).text
    : ''
  const actions = await db
    .select()
    .from(meetingActions)
    .where(eq(meetingActions.meetingId, meeting.id))
    .orderBy(asc(meetingActions.rank))
  const lines = actions.map((a) => {
    const from = written(a.baselineValue, a.unit, meeting.language)
    const to = written(a.targetValue, a.unit, meeting.language)
    const held = a.draftId ? '' : ' (held on the meeting page)'
    return `${a.rank}. ${a.title}, @${a.ownerHandle}: ${a.metricLabel} ${from} → ${to}, ICE ${a.ice.toFixed(1)}${held}`
  })
  return [
    `The ${AGENDA_NAMES[meeting.agenda]} meeting closed.`,
    summary,
    lines.length ? `Actions:\n${lines.join('\n')}` : '',
    lines.length ? 'Approve them in the queue.' : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Tells the place a meeting came from how it ended: the summary of a closed meeting, the reason of
 * a failed one. Each message is keyed `meeting:<id>:summary:<part>` or `meeting:<id>:failed:<part>`,
 * so a second call sends nothing new. A meeting still running is left alone.
 */
export async function deliverMeeting(
  db: Database,
  meeting: MeetingRow,
  deps: MeetingDeliveryDeps,
): Promise<void> {
  if (meeting.state !== 'closed' && meeting.state !== 'failed') return
  const destination = await destinationOf(meeting, deps)
  if (!destination) return
  const [convener] = await db
    .select({ name: meetingParticipants.name })
    .from(meetingParticipants)
    .where(
      and(
        eq(meetingParticipants.meetingId, meeting.id),
        eq(meetingParticipants.handle, meeting.convener),
      ),
    )
  const closed = meeting.state === 'closed'
  const text = closed
    ? await summaryText(db, meeting)
    : `The ${AGENDA_NAMES[meeting.agenda]} meeting failed: ${meeting.error ?? 'no reason was kept'}`
  const requests = await deliveryRequests({
    destination,
    botName: convener?.name ?? `@${meeting.convener}`,
    text,
    link: meetingLink(deps.origin, meeting.projectId, meeting.id),
    pieces: [],
    png: async () => Buffer.alloc(0),
  })
  const kind = closed ? 'summary' : 'failed'
  for (const [part, request] of requests.entries()) {
    await deps.outbox.send(request, { key: `meeting:${meeting.id}:${kind}:${part}` })
  }
}
