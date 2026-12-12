/**
 * The bot meeting room, for the server that runs a meeting and the panel that shows it. A meeting
 * is a bounded deliberation: the server reads the project's numbers into a pack, each bot answers
 * a round with a structured result that cites the pack, and the convener closes with ranked
 * actions. Each action cites a number and becomes a card in the approval queue.
 */
import { z } from 'zod'

import type { MetricResult } from './analysis'
import { BRAND_CHANNEL } from './brand'
import type { AnswerPartView, CitationView } from './panel'

/** The queue channel of a meeting's action cards. Approving one starts the work, nothing is posted. */
export const MEETING_CHANNEL = 'meeting'

/**
 * Channels whose approved cards are "published" in the queue while nothing went out: a brand kit
 * change and a meeting action. Published counts leave them out.
 */
export const NOT_PUBLISHED_CHANNELS: readonly string[] = [BRAND_CHANNEL, MEETING_CHANNEL]

/** The agendas a meeting can be called on. */
export const MEETING_AGENDAS = ['weekly-diagnosis', 'search-and-ai'] as const
export type MeetingAgenda = (typeof MEETING_AGENDAS)[number]

/** Each agenda as the chat apps and the cards name it, in English. The panel has its own copy. */
export const AGENDA_NAMES: Record<MeetingAgenda, string> = {
  'weekly-diagnosis': 'weekly diagnosis',
  'search-and-ai': 'search and AI',
}

/** The agenda a value names, or null for anything else. */
export function agendaOf(value: unknown): MeetingAgenda | null {
  return MEETING_AGENDAS.find((a) => a === value) ?? null
}

/** The agenda of the meeting a queue card came from, or null for any other card. */
export function cardAgenda(card: {
  channel: string
  payload?: Record<string, unknown> | null
}): MeetingAgenda | null {
  return card.channel === MEETING_CHANNEL ? agendaOf(card.payload?.agenda) : null
}

/** Who started a meeting: the owner, a bot on its own, the daily diagnosis or "Run the week". */
export const MEETING_TRIGGERS = ['owner', 'bot', 'diagnosis', 'week'] as const
export type MeetingTrigger = (typeof MEETING_TRIGGERS)[number]

export const MEETING_STATES = [
  'queued',
  'preparing',
  'running',
  'synthesizing',
  'closed',
  'failed',
] as const
export type MeetingState = (typeof MEETING_STATES)[number]

/** The states of a meeting that holds its project: one at a time. */
export const ACTIVE_MEETING_STATES: readonly MeetingState[] = [
  'queued',
  'preparing',
  'running',
  'synthesizing',
]

/** 1 reading, 2 ideas, 3 critique, 4 synthesis; 0 while the pack is read. */
export const MEETING_ROUNDS = { pack: 0, reading: 1, ideas: 2, critique: 3, synthesis: 4 } as const
export type MeetingRound = 1 | 2 | 3 | 4

export const TURN_STATES = ['done', 'refused', 'timed_out'] as const
export type TurnState = (typeof TURN_STATES)[number]

export const ACTION_STATES = [
  'proposed',
  'held',
  'skipped',
  'starting',
  'started',
  'failed',
] as const
export type ActionState = (typeof ACTION_STATES)[number]

/**
 * Where a started action's metric stood at its deadline: it reached the target, it did not, or its
 * source could not be read. Reaching the target is a fact about the metric; it does not prove the
 * action caused it.
 */
export const ACTION_OUTCOMES = ['hit', 'miss', 'unknown'] as const
export type ActionOutcome = (typeof ACTION_OUTCOMES)[number]

/** Where a meeting was called from, which is where its summary goes. */
export type MeetingOrigin = {
  channel: 'panel' | 'app' | 'telegram' | 'group' | 'routine' | 'cron' | 'week'
  chatKey: string | null
}

/** How an approved action starts: one of the owner bot's tasks, or a brief it answers. */
export type ActionKickoff =
  { kind: 'task'; task: string; kinds?: string[] } | { kind: 'handoff'; instruction: string }

/** The longest context the owner may give a meeting. */
export const MEETING_CONTEXT_MAX = 2000

const handle = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,23}$/)
  .describe('A bot handle, without the @.')

/** What `POST /api/projects/:id/meetings` takes. */
export const startMeetingBody = z.object({
  agenda: z.enum(MEETING_AGENDAS),
  convener: handle.optional(),
  invitees: z.array(handle).min(2).max(4).optional(),
  context: z.string().trim().max(MEETING_CONTEXT_MAX).optional(),
})
export type StartMeetingBody = z.infer<typeof startMeetingBody>

/** One meeting in the project's list. */
export type MeetingListItem = {
  id: string
  agenda: MeetingAgenda
  convener: string
  trigger: MeetingTrigger
  state: MeetingState
  createdAt: string
  finishedAt: string | null
  actions: number
  error: string | null
}

/** One number of the pack, as the meeting page lists it. */
export type MeetingFactView = {
  id: string
  ref: string
  label: string
  value: number
  /** The value as the project's language writes it. */
  text: string
  periodFrom: string
  periodTo: string
  source: string
  readAt: string
  trackable: boolean
  stale: boolean
}

/** A text of the meeting with its cited numbers linked, as `panelAnswer` gives it. */
export type CitedView = { parts: AnswerPartView[]; citations: CitationView[] }

export type MeetingTurnView = CitedView & {
  handle: string
  name: string
  state: TurnState
  /** The validated round object; null for a turn that was refused or timed out. */
  payload: unknown
  error: string | null
}

export type MeetingActionView = {
  id: string
  rank: number
  title: string
  owner: string
  baselineFact: string
  metricLabel: string
  /** The baseline and the target as the project's language writes them. */
  baselineText: string
  targetText: string
  deadlineDays: number
  impact: number
  confidence: number
  ease: number
  ice: number
  kickoff: ActionKickoff
  rationale: CitedView
  state: ActionState
  stateReason: string | null
  draftId: string | null
  /** Set on approval: the day the target is judged. */
  deadlineAt: string | null
  /** The tracked metric's latest read, as the project's language writes it. */
  currentText: string | null
  currentReadAt: string | null
  /** One read a day since the action started, oldest first. */
  readings: { day: string; value: number }[]
  outcome: ActionOutcome | null
  outcomeReason: string | null
}

/** One meeting as its page shows it, `GET /api/projects/:id/meetings/:meetingId`. */
export type MeetingView = {
  meeting: MeetingListItem & {
    projectId: string
    language: string
    context: string | null
    round: number
    callBudget: number
    callsUsed: number
    costUsd: number
    costUnknown: boolean
    startedAt: string | null
    summary: CitedView | null
  }
  participants: { handle: string; name: string; role: 'convener' | 'guest' }[]
  pack: {
    results: { ref: string; query: Record<string, unknown>; result: MetricResult; readAt: string }[]
    facts: MeetingFactView[]
    missing: { source: string; reason: string }[]
  }
  rounds: { round: MeetingRound; turns: MeetingTurnView[] }[]
  actions: MeetingActionView[]
}

/** A meeting action card in the queue: the action behind it. */
export type MeetingActionCardView = {
  meetingId: string
  agenda: MeetingAgenda
  convener: string
  owner: string
  metricLabel: string
  baselineText: string
  targetText: string
  deadlineDays: number
  ice: number
  state: ActionState
}
