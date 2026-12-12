/**
 * A closed meeting's actions, ranked by ICE, and the cards the top ones become in the approval
 * queue. The card is the human gate: approving it starts the work (`publisher.ts`), skipping it
 * drops the action.
 */
import { and, count, eq, lt } from 'drizzle-orm'

import { AGENDA_NAMES, MEETING_CHANNEL, type ActionKickoff } from '../../shared/meetings'
import { resolveAnswer, type CitationBench } from '../analysis/citations'
import type { Database } from '../db'
import { drafts, meetingActions, meetings } from '../db/schema'
import { addDraft, decideDraft, DecisionError } from '../queue/store'
import { CARD_TTL_DAYS, MAX_CARDS_PER_MEETING, MAX_WAITING_MEETING_CARDS } from './caps'
import type { MeetingValidator } from './citations'
import { packBench } from './pack/build'
import type { SynthesisAction } from './rounds'
import { loadPack, written, type Writer } from './store'

/** Why an action past the per meeting cap gets no card. */
export const BELOW_THE_CAP = `below the top ${MAX_CARDS_PER_MEETING} by ICE`
/** Why an action gets no card while the queue already holds the most meeting cards it may. */
export const QUEUE_FULL = `${MAX_WAITING_MEETING_CARDS} meeting cards were already waiting in the queue; file it from the meeting page`
/** Why a waiting card was skipped on its own. */
export const CARD_EXPIRED = `Waited ${CARD_TTL_DAYS} days in the queue, and its numbers are now a week old. Call another meeting.`

const DAY_MS = 86_400_000

/** The meeting page an action links to. */
export function meetingLink(
  origin: string,
  projectId: string,
  meetingId: string,
  actionId?: string,
) {
  const page = `${origin}/meetings?project=${projectId}&meeting=${meetingId}`
  return actionId ? `${page}#action-${actionId}` : page
}

function kickoffLine(kickoff: ActionKickoff): string {
  return kickoff.kind === 'task'
    ? `start the ${kickoff.task} task${kickoff.kinds?.length ? ` (${kickoff.kinds.join(', ')})` : ''}`
    : `a brief to the owner bot: ${kickoff.instruction}`
}

/** The card's text: what to do, measured against what, by when, why, and where the meeting is. */
export function cardBody(input: {
  action: Pick<SynthesisAction, 'owner' | 'deadline_days' | 'impact' | 'confidence' | 'ease'> & {
    ice: number
    kickoff: ActionKickoff
  }
  metricLabel: string
  baseline: string
  target: string
  rationale: string
  link: string
}): string {
  const { action } = input
  return [
    `Owner: @${action.owner}`,
    `Measure: ${input.metricLabel}, ${input.baseline} → ${input.target} within ${action.deadline_days} days of your approval`,
    `ICE: ${action.ice.toFixed(1)} (impact ${action.impact}, confidence ${action.confidence}, ease ${action.ease})`,
    `On approval: ${kickoffLine(action.kickoff)}`,
    `Why: ${input.rationale}`,
    `Meeting: ${input.link}`,
  ].join('\n')
}

type ActionRow = typeof meetingActions.$inferSelect
type MeetingRow = typeof meetings.$inferSelect

/** Meeting cards of a project waiting for the owner. */
async function waitingCards(tx: Writer, projectId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.channel, MEETING_CHANNEL),
        eq(drafts.status, 'draft'),
      ),
    )
  return row?.n ?? 0
}

/** Files the card of a stored action, from its own row and the meeting's pack. */
async function fileCard(
  tx: Writer,
  input: { meeting: MeetingRow; action: ActionRow; bench: CitationBench; origin: string },
) {
  const { meeting, action } = input
  const language = meeting.language
  const card = await addDraft(tx, {
    projectId: meeting.projectId,
    agent: action.ownerHandle,
    channel: MEETING_CHANNEL,
    title: action.title,
    body: cardBody({
      action: {
        owner: action.ownerHandle,
        deadline_days: action.deadlineDays,
        impact: action.impact,
        confidence: action.confidence,
        ease: action.ease,
        ice: action.ice,
        kickoff: action.kickoff,
      },
      metricLabel: action.metricLabel,
      baseline: written(action.baselineValue, action.unit, language),
      target: written(action.targetValue, action.unit, language),
      rationale: resolveAnswer(action.rationaleTemplate, input.bench, language).text,
      link: meetingLink(input.origin, meeting.projectId, meeting.id, action.id),
    }),
    rationale: `From the ${AGENDA_NAMES[meeting.agenda]} meeting led by @${meeting.convener}`,
    payload: { meetingId: meeting.id, meetingActionId: action.id, agenda: meeting.agenda },
  })
  await tx
    .update(meetingActions)
    .set({ draftId: card.id, state: 'proposed', stateReason: null })
    .where(eq(meetingActions.id, action.id))
  return card
}

/**
 * Stores the ranked actions and files a card for each of the top `MAX_CARDS_PER_MEETING`, while
 * the project has fewer than `MAX_WAITING_MEETING_CARDS` waiting; the rest are held with why. Runs
 * inside the meeting's closing transaction, so a meeting is closed with its cards or not at all.
 * The baseline value, label and unit come from the fact, never from the model.
 */
export async function fileActions(
  tx: Writer,
  input: {
    meeting: typeof meetings.$inferSelect
    actions: readonly (SynthesisAction & { ice: number; rank: number })[]
    validator: MeetingValidator
    origin: string
  },
): Promise<void> {
  const { meeting, validator } = input
  let waiting = await waitingCards(tx, meeting.projectId)
  for (const action of input.actions) {
    const fact = validator.fact(action.baseline.fact)
    if (!fact)
      throw new Error(`Action "${action.title}" names ${action.baseline.fact}, not in the pack`)
    const top = action.rank <= MAX_CARDS_PER_MEETING
    const filed = top && waiting < MAX_WAITING_MEETING_CARDS
    const [row] = await tx
      .insert(meetingActions)
      .values({
        meetingId: meeting.id,
        projectId: meeting.projectId,
        rank: action.rank,
        title: action.title,
        ownerHandle: action.owner.replace(/^@/, ''),
        baselineFact: fact.id,
        baselineValue: fact.value,
        metricLabel: fact.label,
        unit: fact.unit,
        lowerIsBetter: fact.lowerIsBetter,
        targetValue: action.target,
        deadlineDays: action.deadline_days,
        impact: action.impact,
        confidence: action.confidence,
        ease: action.ease,
        ice: action.ice,
        kickoff: action.kickoff,
        rationaleTemplate: action.rationale,
        cited: validator.citations(action.rationale).map((c) => c.token),
        fromIdeas: action.from_ideas,
        state: filed ? 'proposed' : 'held',
        stateReason: filed ? null : top ? QUEUE_FULL : BELOW_THE_CAP,
        tracker: { origin: originOf(validator, fact.ref), at: fact.at, column: fact.column },
      })
      .returning()
    if (!row || !filed) continue
    await fileCard(tx, { meeting, action: row, bench: validator.bench, origin: input.origin })
    waiting += 1
  }
}

/** The action is not one of this meeting's, or the meeting is not one of this project's. */
export class ActionNotFoundError extends Error {
  constructor(actionId: string) {
    super(`Meeting action ${actionId} is not one of this meeting's`)
    this.name = 'ActionNotFoundError'
  }
}

/** The action cannot get a card: it is not held, or its numbers are too old. */
export class ActionNotFileableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ActionNotFileableError'
  }
}

/**
 * Files the card of a held action, when the owner asks from the meeting page. Asking again files
 * nothing more: an action that already has its card returns it. The owner's own request is not
 * held back by the waiting cap, but a meeting older than `CARD_TTL_DAYS` is: its numbers are old.
 */
export async function fileHeldAction(
  db: Database,
  input: { projectId: string; meetingId: string; actionId: string; origin: string; now?: Date },
): Promise<{ created: boolean; draftId: string }> {
  const now = input.now ?? new Date()
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ action: meetingActions, meeting: meetings })
      .from(meetingActions)
      .innerJoin(meetings, eq(meetings.id, meetingActions.meetingId))
      .where(
        and(
          eq(meetingActions.id, input.actionId),
          eq(meetingActions.meetingId, input.meetingId),
          eq(meetings.projectId, input.projectId),
        ),
      )
      .for('update', { of: meetingActions })
    if (!row) throw new ActionNotFoundError(input.actionId)
    const { action, meeting } = row
    if (action.draftId) return { created: false, draftId: action.draftId }
    if (action.state !== 'held') {
      throw new ActionNotFileableError(`The action is ${action.state}, not held`)
    }
    const closed = meeting.finishedAt ?? meeting.createdAt
    if (now.getTime() - closed.getTime() > CARD_TTL_DAYS * DAY_MS) {
      throw new ActionNotFileableError(
        `The meeting's numbers are more than ${CARD_TTL_DAYS} days old. Call another meeting.`,
      )
    }
    const pack = await loadPack(tx, meeting.id)
    const card = await fileCard(tx, {
      meeting,
      action,
      bench: packBench(pack.entries),
      origin: input.origin,
    })
    return { created: true, draftId: card.id }
  })
}

/**
 * Skips every meeting card that waited `CARD_TTL_DAYS`, with why; its action shows skipped. A card
 * the owner decided on meanwhile is left as the owner left it.
 */
export async function expireWaitingCards(db: Database, now: Date): Promise<number> {
  const old = await db
    .select({ id: drafts.id })
    .from(drafts)
    .where(
      and(
        eq(drafts.channel, MEETING_CHANNEL),
        eq(drafts.status, 'draft'),
        lt(drafts.createdAt, new Date(now.getTime() - CARD_TTL_DAYS * DAY_MS)),
      ),
    )
  let skipped = 0
  for (const { id } of old) {
    try {
      // A skip queues nothing, so the publish queue is never called.
      await decideDraft(db, async () => {}, id, { action: 'skip', reason: CARD_EXPIRED }, now)
      skipped += 1
    } catch (error) {
      if (!(error instanceof DecisionError)) throw error
      console.warn(
        JSON.stringify({
          event: 'meeting_card_expiry_skipped',
          draftId: id,
          message: error.message,
        }),
      )
    }
  }
  return skipped
}

function originOf(validator: MeetingValidator, ref: string) {
  const origin = validator.originOf(ref)
  if (!origin) throw new Error(`The pack has no result ${ref}`)
  return origin
}
