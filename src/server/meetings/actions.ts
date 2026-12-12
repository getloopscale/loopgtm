/**
 * A closed meeting's actions, ranked by ICE, and the cards the top ones become in the approval
 * queue. The card is the human gate: approving it starts the work (`publisher.ts`), skipping it
 * drops the action.
 */
import { eq } from 'drizzle-orm'

import { formatValue } from '../../shared/analysis'
import { AGENDA_NAMES, MEETING_CHANNEL, type ActionKickoff } from '../../shared/meetings'
import { resolveAnswer } from '../analysis/citations'
import { meetingActions, type meetings } from '../db/schema'
import { addDraft } from '../queue/store'
import { MAX_CARDS_PER_MEETING } from './caps'
import type { MeetingValidator } from './citations'
import type { SynthesisAction } from './rounds'
import type { Writer } from './store'

/** Why an action past the per meeting cap gets no card. */
export const BELOW_THE_CAP = `below the top ${MAX_CARDS_PER_MEETING} by ICE`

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
  action: SynthesisAction & { ice: number }
  metricLabel: string
  baseline: string
  target: string
  rationale: string
  link: string
}): string {
  const { action } = input
  return [
    `Owner: @${action.owner}`,
    `Baseline: ${input.metricLabel}, ${input.baseline}`,
    `Target: ${input.target}, ${action.deadline_days} days after you approve`,
    `ICE: ${action.ice.toFixed(1)} (impact ${action.impact}, confidence ${action.confidence}, ease ${action.ease})`,
    `On approval: ${kickoffLine(action.kickoff)}`,
    `Why: ${input.rationale}`,
    `Meeting: ${input.link}`,
  ].join('\n')
}

/**
 * Stores the ranked actions and files a card for each of the top `MAX_CARDS_PER_MEETING`; the rest
 * are held. Runs inside the meeting's closing transaction, so a meeting is closed with its cards
 * or not at all. The baseline value, label and unit come from the fact, never from the model.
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
  for (const action of input.actions) {
    const fact = validator.fact(action.baseline.fact)
    if (!fact)
      throw new Error(`Action "${action.title}" names ${action.baseline.fact}, not in the pack`)
    const filed = action.rank <= MAX_CARDS_PER_MEETING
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
        stateReason: filed ? null : BELOW_THE_CAP,
        tracker: { origin: originOf(validator, fact.ref), at: fact.at, column: fact.column },
      })
      .returning()
    if (!row || !filed) continue
    const language = meeting.language
    const card = await addDraft(tx, {
      projectId: meeting.projectId,
      agent: row.ownerHandle,
      channel: MEETING_CHANNEL,
      title: action.title,
      body: cardBody({
        action: { ...action, owner: row.ownerHandle },
        metricLabel: fact.label,
        baseline: formatValue(fact.value, fact.unit, language, fact.signed),
        target: formatValue(action.target, fact.unit, language),
        rationale: resolveAnswer(action.rationale, validator.bench, language).text,
        link: meetingLink(input.origin, meeting.projectId, meeting.id, row.id),
      }),
      rationale: `From the ${AGENDA_NAMES[meeting.agenda]} meeting led by @${meeting.convener}`,
      payload: { meetingId: meeting.id, meetingActionId: row.id, agenda: meeting.agenda },
    })
    await tx.update(meetingActions).set({ draftId: card.id }).where(eq(meetingActions.id, row.id))
  }
}

function originOf(validator: MeetingValidator, ref: string) {
  const origin = validator.originOf(ref)
  if (!origin) throw new Error(`The pack has no result ${ref}`)
  return origin
}
