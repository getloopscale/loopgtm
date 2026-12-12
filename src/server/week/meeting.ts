import { and, eq } from 'drizzle-orm'

import type { AgentTask, TaskContext } from '../automations/tasks'
import { meetings } from '../db/schema'
import { publicOrigin } from '../oauth-state'

const DAY_MS = 86_400_000

/**
 * The ISO week of a moment in UTC, as a week meeting's trigger key names it: `week:2026-W50`. The
 * week starts on Monday, and week 1 is the one with the year's first Thursday.
 */
export function isoWeekKey(now: Date): string {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const weekday = day.getUTCDay() || 7
  // The Thursday of the same week decides its year.
  const thursday = new Date(day.getTime() + (4 - weekday) * DAY_MS)
  const year = thursday.getUTCFullYear()
  const week = Math.ceil(((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7)
  return `week:${year}-W${String(week).padStart(2, '0')}`
}

export type WeekMeetingDeps = {
  enqueue: (meetingId: string, projectId: string) => Promise<unknown>
  /** The panel's address, for the meeting link. */
  origin: () => string
  now: () => Date
}

/**
 * The last step of a week: it queues a weekly-diagnosis meeting, keyed by the ISO week, and
 * answers with its link, without waiting for it. A second week in the same ISO week starts none
 * and links the meeting already held.
 */
export async function weekMeeting(
  projectId: string,
  ctx: TaskContext,
  deps: WeekMeetingDeps,
): Promise<string> {
  // Loaded on call, as the chat tool does: the meeting engine reads the chat's tools module.
  const [{ startMeeting, DuplicateTriggerError }, { meetingLink }] = await Promise.all([
    import('../meetings/start'),
    import('../meetings/actions'),
  ])
  const now = deps.now()
  const triggerKey = isoWeekKey(now)
  try {
    const meeting = await startMeeting(
      ctx.db,
      {
        projectId,
        agenda: 'weekly-diagnosis',
        trigger: 'week',
        triggerKey,
        requestedBy: 'owner',
        origin: { channel: 'week', chatKey: null },
      },
      (meetingId) => deps.enqueue(meetingId, projectId),
      now,
    )
    return `Meeting queued: ${meetingLink(deps.origin(), projectId, meeting.id)}`
  } catch (error) {
    if (!(error instanceof DuplicateTriggerError)) throw error
    const [held] = await ctx.db
      .select({ id: meetings.id })
      .from(meetings)
      .where(and(eq(meetings.projectId, projectId), eq(meetings.triggerKey, triggerKey)))
    if (!held) throw error
    return `Already met this week: ${meetingLink(deps.origin(), projectId, held.id)}`
  }
}

/** The meeting step as Run the week calls it. */
export const weekMeetingTask: AgentTask = async (projectId, ctx) => {
  const { enqueueMeetingRun } = await import('../meetings/tools')
  return weekMeeting(projectId, ctx, {
    enqueue: enqueueMeetingRun,
    origin: () => publicOrigin(process.env),
    now: () => new Date(),
  })
}
