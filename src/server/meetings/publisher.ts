/**
 * The publisher of the `meeting` channel: approving an action card starts the action. Nothing
 * leaves LoopGTM; the owner bot does the work with its own tools, and what it writes still lands
 * in the approval queue. The owner's approval of the card is the human gate.
 */
import { and, eq } from 'drizzle-orm'

import { AGENDA_NAMES, type ActionKickoff } from '../../shared/meetings'
import { enqueueStartTask } from '../automations/start-task'
import { START_TASKS, type StartTask } from '../agents/tools/cmo'
import { askBot, type BotRun } from '../bots/conversation'
import { getDb, type Database } from '../db'
import { jobBackend } from '../db/job-backend'
import { bots, meetingActions, meetings } from '../db/schema'
import { publicOrigin } from '../oauth-state'
import { PublishError, type Publisher } from '../queue/publish'
import { DOCUMENT_KINDS, type DocumentKind } from '../strategy/kinds'
import { meetingLink } from './actions'
import { written } from './store'

/** How an approved action's work is queued: one of the owner's tasks, or its brief. */
export type ActionQueue = {
  task: (
    projectId: string,
    task: StartTask,
    kinds: readonly DocumentKind[] | undefined,
    opts: { idempotencyKey?: string },
  ) => Promise<{ jobId: string }>
  handoff: (
    input: { actionId: string },
    opts: { idempotencyKey: string },
  ) => Promise<{ jobId: string }>
}

const DAY_MS = 86_400_000

/** One key per action: a publish that runs twice queues the work once. */
export const actionKey = (actionId: string) => `meeting-action:${actionId}`

const productionQueue: ActionQueue = {
  task: (projectId, task, kinds, opts) => enqueueStartTask(projectId, task, kinds, opts),
  handoff: (input, opts) =>
    jobBackend().enqueue({ name: 'meeting-action', input, idempotencyKey: opts.idempotencyKey }),
}

function refuse(message: string): never {
  throw new PublishError(message, { created: false, retryable: false })
}

async function failAction(db: Database, actionId: string, reason: string) {
  await db
    .update(meetingActions)
    .set({ state: 'failed', stateReason: reason })
    .where(eq(meetingActions.id, actionId))
}

async function enqueueKickoff(
  queue: ActionQueue,
  projectId: string,
  actionId: string,
  kickoff: ActionKickoff,
) {
  const idempotencyKey = actionKey(actionId)
  if (kickoff.kind === 'handoff') return queue.handoff({ actionId }, { idempotencyKey })
  const task = START_TASKS.find((t) => t === kickoff.task)
  if (!task) refuse(`There is no task called "${kickoff.task}"`)
  const kinds = kickoff.kinds?.flatMap((k) => DOCUMENT_KINDS.find((d) => d.kind === k)?.kind ?? [])
  return queue.task(projectId, task, kinds, { idempotencyKey })
}

export function meetingPublisher(
  opts: { db?: () => Database; origin?: () => string; queue?: ActionQueue } = {},
): Publisher {
  const db = opts.db ?? getDb
  const origin = opts.origin ?? (() => publicOrigin(process.env))
  const queue = opts.queue ?? productionQueue
  return async (card) => {
    const actionId = card.payload?.meetingActionId
    if (typeof actionId !== 'string') refuse('The card names no meeting action')
    const [action] = await db().select().from(meetingActions).where(eq(meetingActions.id, actionId))
    if (!action || action.draftId !== card.id) {
      refuse(`Meeting action ${actionId} does not belong to card ${card.id}`)
    }
    const url = meetingLink(origin(), action.projectId, action.meetingId, action.id)
    // An earlier attempt started it and its answer was lost: it is done.
    if (action.state === 'started') return { externalUrl: url }
    const [owner] = await db()
      .select({ enabled: bots.enabled })
      .from(bots)
      .where(and(eq(bots.projectId, action.projectId), eq(bots.handle, action.ownerHandle)))
    if (!owner?.enabled) {
      const reason = owner
        ? `@${action.ownerHandle} is turned off`
        : `@${action.ownerHandle} is no longer on the team`
      await failAction(db(), action.id, reason)
      refuse(reason)
    }
    await db()
      .update(meetingActions)
      .set({ state: 'starting' })
      .where(eq(meetingActions.id, action.id))
    let jobId: string
    try {
      ;({ jobId } = await enqueueKickoff(queue, action.projectId, action.id, action.kickoff))
    } catch (error) {
      if (error instanceof PublishError) throw error
      // Nothing was queued under the key, so the next attempt can queue it.
      throw new PublishError(
        `Could not start the action: ${error instanceof Error ? error.message : String(error)}`,
        { created: false },
      )
    }
    const now = new Date()
    await db()
      .update(meetingActions)
      .set({
        state: 'started',
        startedAt: now,
        deadlineAt: new Date(now.getTime() + action.deadlineDays * DAY_MS),
        jobId,
      })
      .where(eq(meetingActions.id, action.id))
    return { externalUrl: url }
  }
}

/** The message an owner bot gets for an approved hand-off action. */
export function actionBrief(
  action: typeof meetingActions.$inferSelect,
  meeting: typeof meetings.$inferSelect,
): string {
  const instruction = action.kickoff.kind === 'handoff' ? action.kickoff.instruction : action.title
  return [
    `The owner approved an action from the ${AGENDA_NAMES[meeting.agenda]} meeting: ${action.title}.`,
    instruction,
    `It is measured by ${action.metricLabel}, from ${written(action.baselineValue, action.unit, meeting.language)} to ${written(action.targetValue, action.unit, meeting.language)} within ${action.deadlineDays} days. Do the work with your tools; what you write goes to the approval queue.`,
  ].join('\n\n')
}

/**
 * Runs an approved hand-off action: the owner bot reads the brief as a hand-off from the convener,
 * one step deep, so it may still hand work on to a teammate.
 */
export async function runMeetingAction(
  db: Database,
  actionId: string,
  opts: { run?: BotRun; signal?: AbortSignal } = {},
): Promise<string> {
  const [row] = await db
    .select({ action: meetingActions, meeting: meetings })
    .from(meetingActions)
    .innerJoin(meetings, eq(meetings.id, meetingActions.meetingId))
    .where(eq(meetingActions.id, actionId))
  if (!row) throw new Error(`Meeting action ${actionId} does not exist`)
  return askBot(
    db,
    row.action.projectId,
    row.action.ownerHandle,
    actionBrief(row.action, row.meeting),
    {
      channel: 'handoff',
      fromHandle: row.meeting.convener,
      depth: 1,
      ...(opts.run ? { run: opts.run } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    },
  )
}
