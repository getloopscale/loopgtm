/**
 * Runs one meeting: the pack is read once, then each round calls every bot at once, and the
 * convener closes with the synthesis. Every step is stored as it ends, so a job that dies is run
 * again from where it stopped: a stored turn is never run twice, and the calls it spent stay
 * counted. A turn has no tools and no side effect, which is what makes running it again safe.
 */
import { setTimeout as sleep } from 'node:timers/promises'

import { NoResultSubmittedError } from 'loopzero-agents'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'

import { formatValue } from '../../shared/analysis'
import { ACTIVE_MEETING_STATES, type MeetingRound, type TurnState } from '../../shared/meetings'
import { BOT_STAGES, type BotStage } from '../bots/presets'
import { listBots } from '../bots/store'
import type { Database } from '../db'
import {
  bots,
  meetingFacts,
  meetingParticipants,
  meetingResults,
  meetings,
  meetingTurns,
  projects,
} from '../db/schema'
import { isProviderBusyError, type ModelChoice } from '../models/fallback'
import type { runForResult } from '../models/run'
import { ModelGaveNoAnswerError, retryOnNoResult } from '../models/settle'
import { publicOrigin } from '../oauth-state'
import { fileActions } from './actions'
import { AGENDAS, type AgendaTemplate } from './agendas'
import {
  BUSY_RETRY_DELAYS_MS,
  CALL_BUDGET_USD,
  CALL_MAX_ITERATIONS,
  SYNTHESIS_CALLS,
  TURN_TIMEOUT_MS,
} from './caps'
import { MeetingValidator } from './citations'
import { notifyMeeting } from './notify'
import { buildPack } from './pack/build'
import type { PackEntry } from './pack/facts'
import type { PackDeps } from './pack/sources'
import {
  meetingSystemPrompt,
  roundMessage,
  type IdeaOnTable,
  type SaidTurn,
  type Speaker,
} from './prompts'
import {
  critiqueSchema,
  ideasSchema,
  rankActions,
  readingSchema,
  synthesisSchema,
  type Synthesis,
  type Teammate,
} from './rounds'
import { loadPack } from './store'

export type EngineDeps = {
  run: typeof runForResult
  pack: PackDeps
  signal: AbortSignal
  /**
   * The job's last attempt. An unexpected error then fails the meeting; before it, the meeting is
   * left as it is so the next attempt goes on from there.
   */
  finalAttempt: boolean
  /** The waits before a model call that gave no answer runs again; the defaults unless given. */
  retryDelaysMs?: readonly number[]
  /** The waits before a call the provider was too busy for runs again; the defaults unless given. */
  busyDelaysMs?: readonly number[]
  turnTimeoutMs?: number
  /** The models a call runs on, the main one first. */
  choices?: readonly ModelChoice[]
  /** The panel's address, for the links on the cards. */
  origin?: string
}

/** A meeting that cannot go on, whatever the attempt: it is failed with this message. */
export class MeetingFailure extends Error {
  constructor(
    readonly meetingId: string,
    message: string,
  ) {
    super(message)
    this.name = 'MeetingFailure'
  }
}

/** The pack holds no number a target could follow: no model call was made. */
export class PackEmptyError extends MeetingFailure {
  constructor(meetingId: string, missing: readonly { source: string; reason: string }[]) {
    super(
      meetingId,
      `The pack has no number it can follow as a target, so the meeting did not start. ${
        missing.length
          ? `Missing: ${missing.map((m) => `${m.source}: ${m.reason}`).join(' ')}`
          : 'Connect a source of visits, Google or AI answers first.'
      }`,
    )
    this.name = 'PackEmptyError'
  }
}

/** The synthesis gave no valid action, on its attempt and its retry. */
export class MeetingNoActionError extends MeetingFailure {
  constructor(
    meetingId: string,
    readonly attempts: number,
    readonly lastIssues: string,
  ) {
    super(meetingId, `The synthesis gave no valid action after ${attempts} attempts: ${lastIssues}`)
    this.name = 'MeetingNoActionError'
  }
}

/** The meeting spent the calls this call may use; a retry names the try it could not repeat. */
class BudgetSpentError extends Error {
  constructor(retryOf?: string) {
    super(retryOf ? `call budget spent before a retry of: ${retryOf}` : 'call budget spent')
    this.name = 'BudgetSpentError'
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

type MeetingRow = typeof meetings.$inferSelect
type Seat = Speaker & { role: 'convener' | 'guest' }
type TeamBot = Teammate & { stage: BotStage | undefined }

/** Everything a round needs, read once per run. */
type Room = {
  db: Database
  deps: EngineDeps
  meeting: MeetingRow
  agenda: AgendaTemplate
  projectName: string
  entries: PackEntry[]
  validator: MeetingValidator
  seats: Seat[]
  team: TeamBot[]
  /**
   * The turns of rounds 1 to 3 that have not taken their first call yet, as `<round>:<handle>`. A
   * retry keeps a call for each of them, so it can never leave a planned turn without one.
   */
  planned: Set<string>
  /** Calls are taken one at a time, so a retry reads `planned` and the count as one. */
  callQueue: Promise<unknown>
}

const turnKey = (round: MeetingRound, handle: string) => `${round}:${handle}`

/** Takes one call from the budget, keeping `reserved` calls for the calls still planned. */
async function takeCall(db: Database, meetingId: string, reserved: number, retryOf?: string) {
  const [row] = await db
    .update(meetings)
    .set({ callsUsed: sql`${meetings.callsUsed} + 1`, updatedAt: new Date() })
    .where(
      and(
        eq(meetings.id, meetingId),
        sql`${meetings.callsUsed} < ${meetings.callBudget} - ${reserved}`,
      ),
    )
    .returning({ id: meetings.id })
  if (!row) throw new BudgetSpentError(retryOf)
}

/**
 * Takes the call of one try of a turn. A turn's first call in rounds 1 to 3 keeps the synthesis's
 * calls; a retry also keeps one for every planned turn still waiting for its first, so only the
 * spare calls pay for it. The synthesis comes last and keeps nothing.
 */
async function takeTurnCall(
  room: Room,
  round: MeetingRound,
  handle: string,
  retryOf: string | undefined,
) {
  const take = async () => {
    const key = turnKey(round, handle)
    const first = room.planned.has(key)
    const reserved = round === 4 ? 0 : first ? SYNTHESIS_CALLS : SYNTHESIS_CALLS + room.planned.size
    try {
      await takeCall(room.db, room.meeting.id, reserved, first ? undefined : retryOf)
    } finally {
      room.planned.delete(key)
    }
  }
  const turn = room.callQueue.then(take, take)
  room.callQueue = turn.catch(() => undefined)
  return turn
}

type CallOutcome<T> =
  | { ok: true; result: T; model: string; cost: number }
  | { ok: false; state: Exclude<TurnState, 'done'>; error: string }

/**
 * One model call of a turn, with the meeting's budget, its timeout and the retry of an empty
 * answer. What ends a turn without an answer is returned, so the meeting goes on; anything else
 * goes up.
 */
async function callOnce<T>(
  room: Room,
  input: {
    round: MeetingRound
    handle: string
    schema: z.ZodType<T>
    system: string
    message: string
  },
  /** What the try before this one ended with, when this call is a retry. */
  retryOf?: string,
): Promise<CallOutcome<T>> {
  const { db, deps, meeting } = room
  const ms = deps.turnTimeoutMs ?? TURN_TIMEOUT_MS
  const timeout = AbortSignal.timeout(ms)
  let lastRefusal: string | null = null
  let previous = retryOf
  try {
    const out = await retryOnNoResult(
      async () => {
        await takeTurnCall(room, input.round, input.handle, previous)
        return deps
          .run({
            name: `meeting-r${input.round}-${input.handle}`,
            system: input.system,
            message: input.message,
            schema: input.schema,
            ledger: { agent: `meeting:${input.handle}`, projectId: meeting.projectId },
            budgetUsd: CALL_BUDGET_USD,
            maxIterations: CALL_MAX_ITERATIONS,
            signal: AbortSignal.any([deps.signal, timeout]),
            onRefused: (m) => {
              lastRefusal = m
            },
            ...(deps.choices ? { choices: deps.choices } : {}),
          })
          .catch((error: unknown) => {
            previous = message(error)
            throw error
          })
      },
      { signal: deps.signal, ...(deps.retryDelaysMs ? { delaysMs: deps.retryDelaysMs } : {}) },
    )
    await db
      .update(meetings)
      .set({
        costUsd: sql`${meetings.costUsd} + ${out.cost}`,
        costUnknown: sql`${meetings.costUnknown} or ${out.costUnknown}`,
        updatedAt: new Date(),
      })
      .where(eq(meetings.id, meeting.id))
    return { ok: true, result: out.result, model: out.model, cost: out.cost }
  } catch (error) {
    if (error instanceof BudgetSpentError)
      return { ok: false, state: 'refused', error: error.message }
    if (error instanceof NoResultSubmittedError) {
      return { ok: false, state: 'refused', error: lastRefusal ?? error.message }
    }
    if (error instanceof ModelGaveNoAnswerError) {
      return { ok: false, state: 'refused', error: error.message }
    }
    if (timeout.aborted && !deps.signal.aborted) {
      return { ok: false, state: 'timed_out', error: `No answer within ${ms / 1000} seconds` }
    }
    throw error
  }
}

/** One turn's call, run again after a wait when the provider was too busy for it. */
async function callModel<T>(room: Room, input: Parameters<typeof callOnce<T>>[1]) {
  const { deps, meeting } = room
  const delays = deps.busyDelaysMs ?? BUSY_RETRY_DELAYS_MS
  let retryOf: string | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      return await callOnce(room, input, retryOf)
    } catch (error) {
      const wait = delays[attempt]
      if (wait === undefined || deps.signal.aborted || !isProviderBusyError(error)) throw error
      console.warn(
        JSON.stringify({
          event: 'meeting_turn_busy',
          meetingId: meeting.id,
          handle: input.handle,
          round: input.round,
          waitMs: wait,
          message: message(error),
        }),
      )
      retryOf = message(error)
      await sleep(wait, undefined, { signal: deps.signal })
    }
  }
}

async function storeTurn(
  room: Room,
  turn: {
    round: MeetingRound
    handle: string
    state: TurnState
    template?: string | null
    payload?: unknown
    error?: string | null
    model?: string | null
    cost?: number | null
  },
) {
  const { db, meeting, validator } = room
  room.planned.delete(turnKey(turn.round, turn.handle))
  await db
    .insert(meetingTurns)
    .values({
      meetingId: meeting.id,
      round: turn.round,
      handle: turn.handle,
      state: turn.state,
      template: turn.template ?? null,
      payload: turn.payload ?? null,
      cited: turn.template ? validator.citations(turn.template).map((c) => c.token) : [],
      error: turn.error ?? null,
      model: turn.model ?? null,
      cost: turn.cost ?? null,
    })
    .onConflictDoNothing()
  await db.update(meetings).set({ updatedAt: new Date() }).where(eq(meetings.id, meeting.id))
  if (turn.state !== 'done') {
    console.warn(
      JSON.stringify({
        event: turn.state === 'timed_out' ? 'meeting_turn_timed_out' : 'meeting_turn_refused',
        meetingId: meeting.id,
        handle: turn.handle,
        round: turn.round,
        message: turn.error,
      }),
    )
  }
}

const storedIdeas = z.object({
  ideas: z.array(z.object({ title: z.string() })),
})

async function turnsOf(room: Room) {
  return room.db.select().from(meetingTurns).where(eq(meetingTurns.meetingId, room.meeting.id))
}

/** The ideas of round 2 under the ids the server gave them: `<handle>-<n>`. */
function ideasOf(turns: Awaited<ReturnType<typeof turnsOf>>) {
  return turns
    .filter((t) => t.round === 2 && t.state === 'done')
    .flatMap((t) => {
      const parsed = storedIdeas.safeParse(t.payload)
      return parsed.success
        ? parsed.data.ideas.map((idea, i) => ({
            id: `${t.handle}-${i + 1}`,
            by: t.handle,
            title: idea.title,
          }))
        : []
    })
}

const storedCritiques = z.object({
  critiques: z.array(z.object({ idea: z.string(), verdict: z.enum(['support', 'challenge']) })),
})

/** The ideas with who supported and who challenged each in round 3, for the synthesis to sort. */
function withVerdicts(
  ideas: ReturnType<typeof ideasOf>,
  turns: Awaited<ReturnType<typeof turnsOf>>,
): IdeaOnTable[] {
  const critiques = turns
    .filter((t) => t.round === 3 && t.state === 'done')
    .flatMap((t) => {
      const parsed = storedCritiques.safeParse(t.payload)
      return parsed.success ? parsed.data.critiques.map((c) => ({ ...c, by: t.handle })) : []
    })
  return ideas.map((idea) => {
    const on = critiques.filter((c) => c.idea === idea.id)
    return {
      ...idea,
      verdicts: {
        support: on.filter((c) => c.verdict === 'support').map((c) => c.by),
        challenge: on.filter((c) => c.verdict === 'challenge').map((c) => c.by),
      },
    }
  })
}

function said(turns: Awaited<ReturnType<typeof turnsOf>>, before: MeetingRound): SaidTurn[] {
  return turns
    .filter((t) => t.round < before && t.state === 'done' && t.template)
    .sort((a, b) => a.round - b.round || a.createdAt.getTime() - b.createdAt.getTime())
    .flatMap((t) =>
      t.round >= 1 && t.round <= 4
        ? [{ round: roundOf(t.round), handle: t.handle, template: t.template ?? '' }]
        : [],
    )
}

function roundOf(n: number): MeetingRound {
  return n === 1 ? 1 : n === 2 ? 2 : n === 3 ? 3 : 4
}

function messageFor(
  room: Room,
  seat: Seat,
  round: MeetingRound,
  turns: Awaited<ReturnType<typeof turnsOf>>,
  extra: { ideas?: IdeaOnTable[]; team?: Teammate[]; refused?: string } = {},
) {
  const { agenda, validator, meeting } = room
  const stage = room.team.find((t) => t.handle === seat.handle)?.stage
  const domain = stage ? (agenda.domains[stage] ?? []).map((n) => `q${n}`) : []
  return roundMessage({
    bot: seat,
    round,
    agenda,
    entries: room.entries,
    missing: meeting.packMissing,
    trackable: validator.trackableIds(),
    domain,
    context: meeting.context,
    said: said(turns, round),
    bench: validator.bench,
    language: meeting.language,
    ...extra,
  })
}

function systemFor(room: Room, seat: Seat, round: MeetingRound) {
  return meetingSystemPrompt({
    bot: seat,
    projectName: room.projectName,
    agenda: room.agenda,
    round,
    language: room.meeting.language,
  })
}

/** One bot's turn in rounds 1 to 3. */
async function runTurn(
  room: Room,
  seat: Seat,
  round: 1 | 2 | 3,
  turns: Awaited<ReturnType<typeof turnsOf>>,
) {
  const { validator, meeting } = room
  const base = { round, handle: seat.handle, system: systemFor(room, seat, round) }
  if (round === 1) {
    const out = await callModel(room, {
      ...base,
      schema: readingSchema(validator),
      message: messageFor(room, seat, round, turns),
    })
    return out.ok
      ? storeTurn(room, {
          round,
          handle: seat.handle,
          state: 'done',
          template: out.result.statement,
          payload: out.result,
          model: out.model,
          cost: out.cost,
        })
      : storeTurn(room, { round, handle: seat.handle, state: out.state, error: out.error })
  }
  if (round === 2) {
    const out = await callModel(room, {
      ...base,
      schema: ideasSchema(validator),
      message: messageFor(room, seat, round, turns),
    })
    if (!out.ok)
      return storeTurn(room, { round, handle: seat.handle, state: out.state, error: out.error })
    const template = out.result.ideas
      .map((idea, i) => {
        const fact = validator.fact(idea.baseline.fact)
        const target = fact
          ? formatValue(idea.target, fact.unit, meeting.language)
          : String(idea.target)
        return `**${seat.handle}-${i + 1}: ${idea.title}**\n\n${idea.pitch}\n\nFrom [[${idea.baseline.fact}]] to ${target}.`
      })
      .join('\n\n')
    return storeTurn(room, {
      round,
      handle: seat.handle,
      state: 'done',
      template,
      payload: out.result,
      model: out.model,
      cost: out.cost,
    })
  }
  const ideas = ideasOf(turns)
  if (!ideas.some((i) => i.by !== seat.handle)) {
    return storeTurn(room, {
      round,
      handle: seat.handle,
      state: 'refused',
      error: 'no idea of a teammate to critique',
    })
  }
  const out = await callModel(room, {
    ...base,
    schema: critiqueSchema(validator, { critic: seat.handle, ideas }),
    message: messageFor(room, seat, round, turns, { ideas }),
  })
  if (!out.ok)
    return storeTurn(room, { round, handle: seat.handle, state: out.state, error: out.error })
  const template = out.result.critiques
    .map(
      (c) => `**${c.verdict === 'support' ? 'Supports' : 'Challenges'} ${c.idea}**: ${c.argument}`,
    )
    .join('\n\n')
  return storeTurn(room, {
    round,
    handle: seat.handle,
    state: 'done',
    template,
    payload: out.result,
    model: out.model,
    cost: out.cost,
  })
}

/** Runs the turns of one round that are not stored yet, all at once. */
async function runRound(room: Room, round: 1 | 2 | 3) {
  await room.db
    .update(meetings)
    .set({ round, updatedAt: new Date() })
    .where(eq(meetings.id, room.meeting.id))
  const turns = await turnsOf(room)
  const pending = room.seats.filter(
    (s) => !turns.some((t) => t.round === round && t.handle === s.handle),
  )
  // Every turn ends and stores itself before an error goes up, so a retry skips them all.
  const settled = await Promise.allSettled(pending.map((seat) => runTurn(room, seat, round, turns)))
  const failed = settled.find((s) => s.status === 'rejected')
  if (failed) throw failed.reason
}

/** The convener's synthesis: one attempt, then one retry that quotes why the first was refused. */
async function synthesize(room: Room): Promise<Synthesis> {
  const { db, meeting, validator } = room
  const convener = room.seats.find((s) => s.role === 'convener') ?? room.seats[0]!
  const turns = await turnsOf(room)
  const ideas = ideasOf(turns)
  const schema = synthesisSchema(validator, { team: room.team, ideas })
  const stored = turns.find((t) => t.round === 4 && t.handle === convener.handle)
  if (stored?.state === 'done') {
    const parsed = schema.safeParse(stored.payload)
    if (parsed.success) return parsed.data
  }
  await db
    .update(meetings)
    .set({ state: 'synthesizing', round: 4, updatedAt: new Date() })
    .where(eq(meetings.id, meeting.id))
  const system = systemFor(room, convener, 4)
  let refused: string | undefined
  const attempts = 2
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const out = await callModel(room, {
      round: 4,
      handle: convener.handle,
      schema,
      system,
      message: messageFor(room, convener, 4, turns, {
        ideas: withVerdicts(ideas, turns),
        team: room.team,
        refused,
      }),
    })
    if (out.ok) {
      await storeTurn(room, {
        round: 4,
        handle: convener.handle,
        state: 'done',
        template: out.result.summary,
        payload: out.result,
        model: out.model,
        cost: out.cost,
      })
      return out.result
    }
    refused = out.error
  }
  await storeTurn(room, {
    round: 4,
    handle: convener.handle,
    state: 'refused',
    error: refused ?? null,
  })
  throw new MeetingNoActionError(meeting.id, attempts, refused ?? 'no answer')
}

/** Reads the pack, stores it with its facts, and lets the rounds start; fails before any call. */
async function preparePack(
  db: Database,
  meeting: MeetingRow,
  agenda: AgendaTemplate,
  deps: EngineDeps,
) {
  const pack = await buildPack(agenda.sources, deps.pack, { maxAgeDays: agenda.maxAgeDays })
  if (!pack.facts.some((f) => f.trackable)) {
    await db.update(meetings).set({ packMissing: pack.missing }).where(eq(meetings.id, meeting.id))
    throw new PackEmptyError(meeting.id, pack.missing)
  }
  return db.transaction(async (tx) => {
    if (pack.entries.length) {
      await tx
        .insert(meetingResults)
        .values(pack.entries.map((e) => ({ meetingId: meeting.id, ...e })))
        .onConflictDoNothing()
    }
    await tx
      .insert(meetingFacts)
      .values(pack.facts.map((f) => ({ meetingId: meeting.id, ...f })))
      .onConflictDoNothing()
    const [next] = await tx
      .update(meetings)
      .set({ state: 'running', round: 1, packMissing: pack.missing, updatedAt: new Date() })
      .where(and(eq(meetings.id, meeting.id), eq(meetings.state, 'preparing')))
      .returning()
    return next ?? meeting
  })
}

async function fail(db: Database, meetingId: string, reason: string) {
  const [failed] = await db
    .update(meetings)
    .set({ state: 'failed', error: reason, finishedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(meetings.id, meetingId), inArray(meetings.state, [...ACTIVE_MEETING_STATES])))
    .returning()
  if (failed) notifyMeeting(failed)
}

/** The bots at the table, with the voice and instructions of their rows. */
async function seatsOf(db: Database, meetingId: string): Promise<Seat[]> {
  const rows = await db
    .select({ seat: meetingParticipants, bot: bots })
    .from(meetingParticipants)
    .leftJoin(bots, eq(bots.id, meetingParticipants.botId))
    .where(eq(meetingParticipants.meetingId, meetingId))
    .orderBy(meetingParticipants.position)
  // A bot deleted after the meeting was called still speaks under the name it had.
  return rows.map(({ seat, bot }) => ({
    handle: seat.handle,
    name: seat.name,
    role: seat.role,
    voice: bot?.voice ?? 'Plain and exact.',
    instructions: bot?.instructions ?? '',
  }))
}

/**
 * Runs a meeting to its end, from wherever it stopped. A meeting already closed or failed is left
 * alone. A loud failure (no trackable fact, no action) fails it at once; any other error fails it
 * on the job's last attempt and is left to the next one before that.
 */
export async function runMeeting(db: Database, meetingId: string, deps: EngineDeps): Promise<void> {
  const [claimed] = await db
    .update(meetings)
    .set({
      state: sql`case when ${meetings.state} = 'queued' then 'preparing' else ${meetings.state} end`,
      startedAt: sql`coalesce(${meetings.startedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(and(eq(meetings.id, meetingId), inArray(meetings.state, [...ACTIVE_MEETING_STATES])))
    .returning()
  if (!claimed) return
  try {
    const agenda = AGENDAS[claimed.agenda]
    const meeting =
      claimed.state === 'preparing' ? await preparePack(db, claimed, agenda, deps) : claimed
    const pack = await loadPack(db, meetingId)
    const [project] = await db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, meeting.projectId))
    const team = (await listBots(db, meeting.projectId))
      .filter((b) => b.enabled)
      .map((b) => ({
        handle: b.handle,
        tasks: b.tasks,
        stage: BOT_STAGES.find((s) => s === b.stage),
      }))
    const seats = await seatsOf(db, meetingId)
    const stored = await db
      .select({ round: meetingTurns.round, handle: meetingTurns.handle })
      .from(meetingTurns)
      .where(eq(meetingTurns.meetingId, meetingId))
    const room: Room = {
      db,
      deps,
      meeting,
      agenda,
      projectName: project?.name ?? '',
      entries: pack.entries,
      validator: new MeetingValidator({
        entries: pack.entries,
        facts: pack.facts,
        known: [...agenda.questions, meeting.context ?? ''].join('\n'),
        language: meeting.language,
      }),
      seats,
      team,
      planned: new Set(
        meeting.state === 'running'
          ? ([1, 2, 3] as const).flatMap((round) =>
              seats
                .filter((s) => !stored.some((t) => t.round === round && t.handle === s.handle))
                .map((s) => turnKey(round, s.handle)),
            )
          : [],
      ),
      callQueue: Promise.resolve(),
    }
    if (meeting.state === 'running') {
      for (const round of [1, 2, 3] as const) await runRound(room, round)
    }
    const synthesis = await synthesize(room)
    const closed = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(meetings)
        .set({
          state: 'closed',
          summaryTemplate: synthesis.summary,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(meetings.id, meetingId), eq(meetings.state, 'synthesizing')))
        .returning()
      if (!row) return undefined
      await fileActions(tx, {
        meeting: row,
        actions: rankActions(synthesis.actions),
        validator: room.validator,
        origin: deps.origin ?? publicOrigin(process.env),
      })
      return row
    })
    if (closed) notifyMeeting(closed)
  } catch (error) {
    if (error instanceof MeetingFailure || deps.finalAttempt)
      await fail(db, meetingId, message(error))
    throw error
  }
}
