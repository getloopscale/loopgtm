/**
 * Follows the target of every started action: once a day the number its baseline came from is
 * read again from the same source, and after the deadline the action is judged. A hit means the
 * metric reached the target by then; it does not prove the action moved it.
 */
import { and, eq, isNull } from 'drizzle-orm'

import type { MetricResult } from '../../shared/analysis'
import type { ActionOutcome } from '../../shared/meetings'
import { MetricUnavailableError } from '../analysis/catalog'
import { lookupCitation } from '../analysis/citations'
import type { Database } from '../db'
import { meetingActionReadings, meetingActions } from '../db/schema'
import { packBench } from './pack/build'
import { rebuild, type PackDeps, type PackOrigin } from './pack/sources'

/**
 * Days after the deadline a source may stay unreadable before the outcome is unknown. Search
 * Console reports two or three days late.
 */
export const TRACK_GRACE_DAYS = 3

const DAY_MS = 86_400_000

type Verdict = { outcome: ActionOutcome; reason: string | null }

/**
 * The outcome of an action on `now`, or null while it is not due. Before the deadline nothing is
 * judged; after it a read value is a hit when it reached the target in the metric's better
 * direction, and a miss otherwise. With no value, the action waits `TRACK_GRACE_DAYS` and is then
 * unknown, with why.
 */
export function judge(input: {
  value: number | null
  target: number
  lowerIsBetter: boolean
  deadlineAt: Date
  now: Date
  unavailable: string | null
}): Verdict | null {
  const { value, target, now, deadlineAt } = input
  if (now < deadlineAt) return null
  if (value !== null) {
    const reached = input.lowerIsBetter ? value <= target : value >= target
    return { outcome: reached ? 'hit' : 'miss', reason: null }
  }
  if (now.getTime() < deadlineAt.getTime() + TRACK_GRACE_DAYS * DAY_MS) return null
  return {
    outcome: 'unknown',
    reason: `${input.unavailable ?? 'The metric could not be read'} (${TRACK_GRACE_DAYS} days after the deadline)`,
  }
}

type Read = { result: MetricResult } | { unavailable: string }

/** One project's sources, each read at most once per run however many actions follow it. */
function reader(deps: PackDeps) {
  const reads = new Map<string, Promise<Read>>()
  return (origin: PackOrigin): Promise<Read> => {
    const key = JSON.stringify(origin)
    let read = reads.get(key)
    if (!read) {
      read = rebuild(origin, deps).then(
        (result): Read => ({ result }),
        (error: unknown): Read => {
          if (error instanceof MetricUnavailableError) return { unavailable: error.message }
          throw error
        },
      )
      reads.set(key, read)
    }
    return read
  }
}

/** A failure to follow one project's targets; the others were still followed. */
export class TrackingError extends Error {
  constructor(readonly failures: readonly { projectId: string; error: unknown }[]) {
    super(
      `Could not follow the targets of ${failures.length} project(s): ${failures
        .map(
          (f) => `${f.projectId}: ${f.error instanceof Error ? f.error.message : String(f.error)}`,
        )
        .join('; ')}`,
    )
    this.name = 'TrackingError'
  }
}

type ActionRow = typeof meetingActions.$inferSelect

/** Reads one action's number for `day`, stores the first read of the day, and judges it. */
async function trackOne(
  db: Database,
  action: ActionRow,
  read: (origin: PackOrigin) => Promise<Read>,
  now: Date,
): Promise<{ stored: boolean; judged: boolean }> {
  const day = now.toISOString().slice(0, 10)
  let value: number | null = null
  let unavailable: string | null = null
  if (!action.tracker) {
    unavailable = 'The action names no number to follow'
  } else {
    const got = await read(action.tracker.origin)
    if ('unavailable' in got) {
      unavailable = got.unavailable
    } else {
      const { at, column } = action.tracker
      value =
        lookupCitation(packBench([{ ref: 't', result: got.result }]), 't', at, column)?.value ??
        null
      if (value === null) unavailable = `${got.result.title} no longer has ${action.metricLabel}`
    }
  }
  let stored = false
  if (value !== null) {
    const [inserted] = await db
      .insert(meetingActionReadings)
      .values({ actionId: action.id, day, value, readAt: now })
      .onConflictDoNothing()
      .returning()
    if (inserted) {
      stored = true
      await db
        .update(meetingActions)
        .set({ currentValue: value, currentReadAt: now })
        .where(eq(meetingActions.id, action.id))
    } else {
      // Read already today: that read stands, so a second run changes nothing.
      const [first] = await db
        .select({ value: meetingActionReadings.value })
        .from(meetingActionReadings)
        .where(
          and(eq(meetingActionReadings.actionId, action.id), eq(meetingActionReadings.day, day)),
        )
      value = first?.value ?? value
    }
  }
  if (!action.deadlineAt) return { stored, judged: false }
  const verdict = judge({
    value,
    target: action.targetValue,
    lowerIsBetter: action.lowerIsBetter,
    deadlineAt: action.deadlineAt,
    now,
    unavailable,
  })
  if (!verdict) return { stored, judged: false }
  await db
    .update(meetingActions)
    .set({ outcome: verdict.outcome, outcomeReason: verdict.reason, outcomeAt: now })
    .where(and(eq(meetingActions.id, action.id), isNull(meetingActions.outcome)))
  return { stored, judged: true }
}

/**
 * Follows every started action that has no outcome yet. A project whose source fails for a reason
 * other than not being connected is reported in a `TrackingError` once every other project was
 * followed.
 */
export async function trackTargets(
  db: Database,
  opts: { now: Date; deps: (projectId: string) => PackDeps },
): Promise<{ read: number; judged: number }> {
  const actions = await db
    .select()
    .from(meetingActions)
    .where(and(eq(meetingActions.state, 'started'), isNull(meetingActions.outcome)))
  const byProject = new Map<string, ActionRow[]>()
  for (const action of actions) {
    byProject.set(action.projectId, [...(byProject.get(action.projectId) ?? []), action])
  }
  const counts = { read: 0, judged: 0 }
  const failures: { projectId: string; error: unknown }[] = []
  for (const [projectId, rows] of byProject) {
    const read = reader(opts.deps(projectId))
    try {
      for (const action of rows) {
        const done = await trackOne(db, action, read, opts.now)
        if (done.stored) counts.read += 1
        if (done.judged) counts.judged += 1
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'meeting_tracking_failed',
          projectId,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      failures.push({ projectId, error })
    }
  }
  if (failures.length > 0) throw new TrackingError(failures)
  return counts
}
