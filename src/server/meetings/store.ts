import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'

import { formatValue, type Unit } from '../../shared/analysis'
import {
  agendaOf,
  type MeetingActionCardView,
  type MeetingActionView,
  type MeetingListItem,
  type MeetingView,
} from '../../shared/meetings'
import { panelAnswer } from '../analysis/citations'
import type { Database } from '../db'
import {
  bots,
  meetingActionReadings,
  meetingActions,
  meetingFacts,
  meetingMessages,
  meetingParticipants,
  meetingResults,
  meetings,
  meetingTurns,
} from '../db/schema'
import { packBench } from './pack/build'
import type { PackEntry, PackFact } from './pack/facts'
import { buildThread, citedFacts, liveOf, shapingIdeas, type ThreadInput } from './thread'

/** What a write inside a transaction needs: a database or the transaction itself. */
export type Writer = Pick<Database, 'insert' | 'update' | 'select'>

type MeetingRow = typeof meetings.$inferSelect

export function listItem(row: MeetingRow, actions: number): MeetingListItem {
  return {
    id: row.id,
    agenda: row.agenda,
    convener: row.convener,
    trigger: row.trigger,
    state: row.state,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    actions,
    error: row.error,
  }
}

/** The project's meetings, newest first, with how many actions each closed with. */
export async function listMeetings(db: Database, projectId: string): Promise<MeetingListItem[]> {
  // A join, not a correlated subquery: Drizzle writes a column inside `sql` without its table, so
  // `meetings.id` there would read as the actions' own id.
  const rows = await db
    .select({ meeting: meetings, actions: count(meetingActions.id) })
    .from(meetings)
    .leftJoin(meetingActions, eq(meetingActions.meetingId, meetings.id))
    .where(eq(meetings.projectId, projectId))
    .groupBy(meetings.id)
    .orderBy(desc(meetings.createdAt))
    .limit(100)
  return rows.map((r) => listItem(r.meeting, r.actions))
}

/** A meeting's pack as stored: its results, its facts and the sources it could not read. */
export async function loadPack(db: Pick<Database, 'select'>, meetingId: string) {
  const [results, facts] = await Promise.all([
    db
      .select()
      .from(meetingResults)
      .where(eq(meetingResults.meetingId, meetingId))
      .orderBy(asc(meetingResults.readAt), asc(meetingResults.ref)),
    db.select().from(meetingFacts).where(eq(meetingFacts.meetingId, meetingId)),
  ])
  const entries: PackEntry[] = results
    .map((r) => ({ ref: r.ref, origin: r.origin, result: r.result, readAt: r.readAt }))
    .sort((a, b) => Number(a.ref.slice(1)) - Number(b.ref.slice(1)))
  const packFacts: PackFact[] = facts.map((f) => ({
    id: f.id,
    ref: f.ref,
    at: f.at,
    column: f.column,
    label: f.label,
    value: f.value,
    unit: unitOf(f.unit),
    signed: f.signed,
    lowerIsBetter: f.lowerIsBetter,
    periodFrom: f.periodFrom,
    periodTo: f.periodTo,
    source: f.source,
    readAt: f.readAt,
    stale: f.stale,
    trackable: f.trackable,
  }))
  return { entries, facts: packFacts }
}

const UNITS: readonly (Unit | 'percent')[] = [
  'count',
  'position',
  'ratio',
  'text',
  'date',
  'percent',
]
function unitOf(value: string): Unit | 'percent' {
  return UNITS.find((u) => u === value) ?? 'count'
}

/** A value as the project's language writes it, in the unit of its fact. */
export function written(value: number, unit: string, language: string): string {
  return formatValue(value, unitOf(unit), language)
}

/**
 * One meeting of a project as its page shows it, every turn rendered against the pack as an
 * analyst answer is. The project is part of the lookup, so an id of another project reads nothing.
 */
export async function readMeeting(
  db: Database,
  projectId: string,
  meetingId: string,
): Promise<MeetingView | null> {
  const [row] = await db
    .select()
    .from(meetings)
    .where(and(eq(meetings.id, meetingId), eq(meetings.projectId, projectId)))
  if (!row) return null
  const [pack, seats, turns, actions, messages] = await Promise.all([
    loadPack(db, meetingId),
    db
      .select({
        handle: meetingParticipants.handle,
        name: meetingParticipants.name,
        role: meetingParticipants.role,
        stage: bots.stage,
        preset: bots.preset,
        look: bots.look,
      })
      .from(meetingParticipants)
      .leftJoin(bots, eq(bots.id, meetingParticipants.botId))
      .where(eq(meetingParticipants.meetingId, meetingId))
      .orderBy(asc(meetingParticipants.position)),
    db
      .select()
      .from(meetingTurns)
      .where(eq(meetingTurns.meetingId, meetingId))
      .orderBy(asc(meetingTurns.round), asc(meetingTurns.createdAt)),
    db
      .select()
      .from(meetingActions)
      .where(eq(meetingActions.meetingId, meetingId))
      .orderBy(asc(meetingActions.rank)),
    db
      .select()
      .from(meetingMessages)
      .where(eq(meetingMessages.meetingId, meetingId))
      .orderBy(asc(meetingMessages.createdAt)),
  ])
  const readings = actions.length
    ? await db
        .select()
        .from(meetingActionReadings)
        .where(
          inArray(
            meetingActionReadings.actionId,
            actions.map((a) => a.id),
          ),
        )
        .orderBy(asc(meetingActionReadings.day))
    : []
  const bench = packBench(pack.entries)
  const cited = (template: string | null) => {
    const { parts, citations } = panelAnswer(template ?? '', bench, row.language)
    return {
      parts,
      citations: citations.map((c) => ({
        result: c.result,
        at: c.at,
        column: c.column,
        text: c.text,
      })),
    }
  }
  const actionViews: MeetingActionView[] = actions.map((a) => ({
    id: a.id,
    rank: a.rank,
    title: a.title,
    owner: a.ownerHandle,
    baselineFact: a.baselineFact,
    metricLabel: a.metricLabel,
    baselineText: written(a.baselineValue, a.unit, row.language),
    targetText: written(a.targetValue, a.unit, row.language),
    deadlineDays: a.deadlineDays,
    impact: a.impact,
    confidence: a.confidence,
    ease: a.ease,
    ice: a.ice,
    kickoff: a.kickoff,
    rationale: cited(a.rationaleTemplate),
    state: a.state,
    stateReason: a.stateReason,
    draftId: a.draftId,
    deadlineAt: a.deadlineAt?.toISOString() ?? null,
    currentText: a.currentValue === null ? null : written(a.currentValue, a.unit, row.language),
    currentReadAt: a.currentReadAt?.toISOString() ?? null,
    readings: readings
      .filter((r) => r.actionId === a.id)
      .map((r) => ({ day: r.day, value: r.value })),
    outcome: a.outcome,
    outcomeReason: a.outcomeReason,
  }))
  const threadInput: ThreadInput = {
    meeting: row,
    seats,
    turns,
    messages,
    actions: actionViews,
    facts: new Map(pack.facts.map((f) => [f.id, f])),
    cite: cited,
  }
  const thread = buildThread(threadInput)
  return {
    meeting: {
      ...listItem(row, actions.length),
      projectId: row.projectId,
      language: row.language,
      context: row.context,
      round: row.round,
      callBudget: row.callBudget,
      callsUsed: row.callsUsed,
      costUsd: row.costUsd,
      costUnknown: row.costUnknown,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      startedAt: row.startedAt?.toISOString() ?? null,
      summary: row.summaryTemplate ? cited(row.summaryTemplate) : null,
    },
    participants: seats.map((s) => ({
      handle: s.handle,
      name: s.name,
      role: s.role,
      face:
        s.stage === null || s.preset === null
          ? null
          : { handle: s.handle, stage: s.stage, preset: s.preset, look: s.look ?? null },
    })),
    pack: {
      results: pack.entries.map((e) => ({
        ref: e.ref,
        query: e.origin.kind === 'metric' ? { ...e.origin.query } : { source: e.origin.kind },
        result: e.result,
        readAt: e.readAt.toISOString(),
      })),
      facts: pack.facts
        .sort((a, b) => Number(b.trackable) - Number(a.trackable) || a.id.localeCompare(b.id))
        .map((f) => ({
          id: f.id,
          ref: f.ref,
          label: f.label,
          value: f.value,
          text: formatValue(f.value, f.unit, row.language, f.signed),
          periodFrom: f.periodFrom,
          periodTo: f.periodTo,
          source: f.source,
          readAt: f.readAt.toISOString(),
          trackable: f.trackable,
          stale: f.stale,
        })),
      missing: row.packMissing,
    },
    thread,
    live: liveOf(threadInput),
    cited: citedFacts(thread),
    shaping: shapingIdeas(thread),
    actions: actionViews,
  }
}

/** The action behind each meeting card, by card id, for the queue. */
export async function meetingActionViews(
  db: Database,
  draftIds: readonly string[],
): Promise<Map<string, MeetingActionCardView>> {
  if (draftIds.length === 0) return new Map()
  const rows = await db
    .select({ action: meetingActions, meeting: meetings })
    .from(meetingActions)
    .innerJoin(meetings, eq(meetings.id, meetingActions.meetingId))
    .where(inArray(meetingActions.draftId, [...draftIds]))
  const out = new Map<string, MeetingActionCardView>()
  for (const { action, meeting } of rows) {
    const agenda = agendaOf(meeting.agenda)
    if (!action.draftId || !agenda) continue
    out.set(action.draftId, {
      meetingId: meeting.id,
      agenda,
      convener: meeting.convener,
      owner: action.ownerHandle,
      metricLabel: action.metricLabel,
      baselineText: written(action.baselineValue, action.unit, meeting.language),
      targetText: written(action.targetValue, action.unit, meeting.language),
      deadlineDays: action.deadlineDays,
      ice: action.ice,
      state: action.state,
    })
  }
  return out
}
