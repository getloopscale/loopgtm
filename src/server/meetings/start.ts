import { and, eq, gte, inArray, lt } from 'drizzle-orm'

import {
  ACTIVE_MEETING_STATES,
  type MeetingAgenda,
  type MeetingListItem,
  type MeetingOrigin,
  type MeetingTrigger,
} from '../../shared/meetings'
import { listBots, type Bot } from '../bots/store'
import { PRESET_BOTS, type BotStage } from '../bots/presets'
import type { Database } from '../db'
import { meetingParticipants, meetings, projects } from '../db/schema'
import { AGENDAS } from './agendas'
import { BOT_MEETINGS_PER_DAY, callBudget, OWNER_MEETINGS_PER_DAY, STALE_AFTER_MS } from './caps'
import { agendaRefusal } from './preconditions'
import { listItem } from './store'

/** A start while the project already has a meeting queued or running. */
export class MeetingActiveError extends Error {
  constructor(readonly meetingId: string) {
    super(`The project already has meeting ${meetingId} in progress; wait for it to close`)
    this.name = 'MeetingActiveError'
  }
}

/** A start past the day's cap for its trigger. */
export class MeetingCapError extends Error {
  constructor(
    readonly cap: number,
    readonly resetsAt: Date,
  ) {
    super(
      `The project already had ${cap} meetings of this kind today; the count starts again at ${resetsAt.toISOString()}`,
    )
    this.name = 'MeetingCapError'
  }
}

/**
 * The agenda cannot run as asked: a bot that is off or unknown, too few invitees, or what the
 * agenda needs is not there yet (nothing published, no launch context, no competitors document).
 */
export class AgendaPreconditionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AgendaPreconditionError'
  }
}

/** An automatic trigger whose key already started a meeting: one per day or week. */
export class DuplicateTriggerError extends Error {
  constructor(readonly triggerKey: string) {
    super(`A meeting for ${triggerKey} was already held`)
    this.name = 'DuplicateTriggerError'
  }
}

export class MeetingProjectNotFoundError extends Error {
  constructor(readonly projectId: string) {
    super(`Project ${projectId} does not exist`)
    this.name = 'MeetingProjectNotFoundError'
  }
}

export type StartMeetingInput = {
  projectId: string
  agenda: MeetingAgenda
  trigger: MeetingTrigger
  /** `owner`, `bot:<handle>` or `cron`. */
  requestedBy: string
  origin: MeetingOrigin
  /** Handles that replace the agenda's default convener or invitees. */
  convener?: string
  invitees?: readonly string[]
  context?: string
  /** The launch agenda only: `YYYY-MM-DD`, which bounds the actions' deadlines. */
  launchDate?: string
  triggerKey?: string
}

const DAY_MS = 86_400_000

/** Midnight UTC of the day `now` is in, and of the next. */
function utcDay(now: Date) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  return { start, next: new Date(start.getTime() + DAY_MS) }
}

/** The triggers that count against each daily cap. */
const CAPS: Partial<Record<MeetingTrigger, number>> = {
  owner: OWNER_MEETINGS_PER_DAY,
  bot: BOT_MEETINGS_PER_DAY,
}

/** The enabled preset bot of a stage, or the bot with that stage's preset handle. */
function byStage(team: readonly Bot[], stage: BotStage): Bot | undefined {
  return (
    team.find((b) => b.preset && b.stage === stage) ??
    team.find((b) => b.handle === PRESET_BOTS.find((p) => p.stage === stage)?.handle)
  )
}

function byHandle(team: readonly Bot[], handle: string): Bot {
  const bot = team.find((b) => b.handle === handle.replace(/^@/, ''))
  if (!bot) throw new AgendaPreconditionError(`The project has no bot @${handle}`)
  return bot
}

/** Who sits in: the convener first, then the invitees; a bot that is off is left out. */
function seats(team: readonly Bot[], input: StartMeetingInput) {
  const agenda = AGENDAS[input.agenda]
  const convener = input.convener ? byHandle(team, input.convener) : byStage(team, agenda.convener)
  if (!convener) {
    throw new AgendaPreconditionError(`The project has no ${agenda.convener} bot to lead it`)
  }
  if (!convener.enabled) {
    throw new AgendaPreconditionError(`@${convener.handle} is turned off and cannot lead it`)
  }
  const wanted = input.invitees
    ? input.invitees.map((h) => byHandle(team, h))
    : agenda.invite.flatMap((stage) => byStage(team, stage) ?? [])
  const invited = wanted.filter(
    (b, i) => b.handle !== convener.handle && wanted.findIndex((w) => w.id === b.id) === i,
  )
  const off = invited.filter((b) => !b.enabled)
  const guests = invited.filter((b) => b.enabled)
  if (guests.length < 2) {
    const why = off.length
      ? `${off.map((b) => `@${b.handle}`).join(' and ')} ${off.length === 1 ? 'is' : 'are'} turned off`
      : 'not enough teammates were invited'
    throw new AgendaPreconditionError(
      `A meeting needs at least 2 teammates besides @${convener.handle}: ${why}`,
    )
  }
  return [convener, ...guests]
}

/**
 * Calls a meeting and hands it to `enqueue`. A meeting that stopped moving 30 minutes ago is failed
 * first; a live one makes this throw `MeetingActiveError`. The day's cap of the trigger is checked
 * and the bots are seated before anything is stored. When `enqueue` fails, the meeting is failed so
 * it never holds the project, and the error goes up.
 */
/** Why a meeting that stopped moving was failed. */
export const STALLED_ERROR =
  'The meeting stopped moving, probably because the server restarted under it'

/**
 * Fails every active meeting that has not moved for `STALE_AFTER_MS`, of one project or of all,
 * and returns how many. A meeting job runs for 15 minutes at most, so such a meeting has no worker.
 */
export async function failStalledMeetings(
  db: Database,
  now: Date,
  projectId?: string,
): Promise<number> {
  const stalled = await db
    .update(meetings)
    .set({ state: 'failed', error: STALLED_ERROR, finishedAt: now, updatedAt: now })
    .where(
      and(
        projectId ? eq(meetings.projectId, projectId) : undefined,
        inArray(meetings.state, [...ACTIVE_MEETING_STATES]),
        lt(meetings.updatedAt, new Date(now.getTime() - STALE_AFTER_MS)),
      ),
    )
    .returning({ id: meetings.id })
  return stalled.length
}

export async function startMeeting(
  db: Database,
  input: StartMeetingInput,
  enqueue: (meetingId: string) => Promise<unknown>,
  now = new Date(),
): Promise<MeetingListItem> {
  const [project] = await db
    .select({ id: projects.id, language: projects.language })
    .from(projects)
    .where(eq(projects.id, input.projectId))
  if (!project) throw new MeetingProjectNotFoundError(input.projectId)

  await failStalledMeetings(db, now, input.projectId)

  const cap = CAPS[input.trigger]
  if (cap !== undefined) {
    const day = utcDay(now)
    const today = await db
      .select({ id: meetings.id })
      .from(meetings)
      .where(
        and(
          eq(meetings.projectId, input.projectId),
          eq(meetings.trigger, input.trigger),
          gte(meetings.createdAt, day.start),
        ),
      )
    if (today.length >= cap) throw new MeetingCapError(cap, day.next)
  }

  const team = await listBots(db, input.projectId)
  const seated = seats(team, input)
  const refusal = await agendaRefusal(db, input, now)
  if (refusal) throw new AgendaPreconditionError(refusal)

  const row = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(meetings)
      .values({
        projectId: input.projectId,
        agenda: input.agenda,
        convener: seated[0]!.handle,
        trigger: input.trigger,
        triggerKey: input.triggerKey ?? null,
        requestedBy: input.requestedBy,
        context: input.context?.trim() || null,
        launchDate: input.launchDate ?? null,
        origin: input.origin,
        language: project.language,
        callBudget: callBudget(seated.length),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning()
    if (!inserted) return undefined
    await tx.insert(meetingParticipants).values(
      seated.map((bot, position) => ({
        meetingId: inserted.id,
        handle: bot.handle,
        botId: bot.id,
        name: bot.name,
        role: position === 0 ? ('convener' as const) : ('guest' as const),
        position,
      })),
    )
    return inserted
  })
  if (!row) {
    const [active] = await db
      .select({ id: meetings.id })
      .from(meetings)
      .where(
        and(
          eq(meetings.projectId, input.projectId),
          inArray(meetings.state, [...ACTIVE_MEETING_STATES]),
        ),
      )
    // No active meeting means the trigger key was taken: that meeting already happened.
    throw active
      ? new MeetingActiveError(active.id)
      : new DuplicateTriggerError(input.triggerKey ?? 'this trigger')
  }
  try {
    await enqueue(row.id)
  } catch (error) {
    await db
      .update(meetings)
      .set({
        state: 'failed',
        error: `The meeting could not be queued: ${error instanceof Error ? error.message : String(error)}`,
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(meetings.id, row.id))
    throw error
  }
  return listItem(row, 0)
}
