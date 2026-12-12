import type { meetings } from '../db/schema'

/**
 * Tells where a meeting ended. In this version the summary stays on the panel: a meeting called
 * from a chat app or by a trigger has no delivery yet, which is logged rather than dropped
 * silently. Every end is logged with what it cost, to read the real numbers after the first week.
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
  if (meeting.origin.channel !== 'panel' && meeting.origin.channel !== 'app') {
    console.warn(
      JSON.stringify({
        event: 'meeting_summary_not_delivered',
        meetingId: meeting.id,
        channel: meeting.origin.channel,
        reason: 'delivery to chat apps is not built yet; the summary is on the panel',
      }),
    )
  }
}
