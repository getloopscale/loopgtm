import type { meetings } from '../db/schema'

/**
 * Logs every end of a meeting with what it cost, to read the real numbers after the first week.
 * Telling the place it came from is `deliverMeeting`'s.
 */
export function notifyMeeting(meeting: typeof meetings.$inferSelect): void {
  const ms =
    meeting.startedAt && meeting.finishedAt
      ? meeting.finishedAt.getTime() - meeting.startedAt.getTime()
      : null
  console.info(
    JSON.stringify({
      event: meeting.state === 'closed' ? 'meeting_closed' : 'meeting_failed',
      meetingId: meeting.id,
      projectId: meeting.projectId,
      agenda: meeting.agenda,
      calls_used: meeting.callsUsed,
      cost_usd: meeting.costUsd,
      cost_unknown: meeting.costUnknown,
      ms,
      ...(meeting.state === 'failed' ? { error: meeting.error } : {}),
    }),
  )
}
