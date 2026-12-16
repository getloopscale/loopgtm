/**
 * The bot meeting room, for the server that runs a meeting and the panel that shows it. A meeting
 * is a bounded deliberation: the server reads the project's numbers into a pack, each bot answers
 * a round with a structured result that cites the pack, and the convener closes with ranked
 * actions. Each action cites a number and becomes a card in the approval queue.
 */
import { z } from 'zod'

import type { MetricResult } from './analysis'
import type { BotLook } from './bot-look'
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
export const MEETING_AGENDAS = [
  'weekly-diagnosis',
  'search-and-ai',
  'content-brainstorm',
  'published-review',
  'launch',
  'competition',
] as const
export type MeetingAgenda = (typeof MEETING_AGENDAS)[number]

/** Each agenda as the chat apps and the cards name it, in English. The panel has its own copy. */
export const AGENDA_NAMES: Record<MeetingAgenda, string> = {
  'weekly-diagnosis': 'weekly diagnosis',
  'search-and-ai': 'search and AI',
  'content-brainstorm': 'content brainstorm',
  'published-review': 'published review',
  launch: 'launch',
  competition: 'competition',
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

/**
 * A strategy document a meeting reads as context, cut to a cap: the bots read it and never cite
 * it, so every idea and action still rests on a number of the pack.
 */
export type MeetingDocument = { kind: string; title: string; text: string; cut: boolean }

/** The longest context the owner may give a meeting. */
export const MEETING_CONTEXT_MAX = 2000

/** The shortest context a launch meeting takes: what launches, when and where, in a sentence. */
export const LAUNCH_CONTEXT_MIN = 40

/** The longest message the owner may write in a meeting. */
export const OWNER_MESSAGE_MAX = 1000

/** What `POST /api/projects/:id/meetings/:meetingId/messages` takes. */
export const ownerMessageBody = z.object({
  text: z.string().trim().min(1).max(OWNER_MESSAGE_MAX),
})
export type OwnerMessageBody = z.infer<typeof ownerMessageBody>

/** The handles a text names with @, in order, once each. */
export function mentionsIn(text: string, handles: readonly string[]): string[] {
  const named = [...text.matchAll(/(?<![\w@])@([a-z][a-z0-9-]{1,23})/gi)].map((m) =>
    m[1]!.toLowerCase(),
  )
  return [...new Set(named)].filter((h) => handles.includes(h))
}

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
  /** The launch agenda only: the day it launches, which bounds the actions' deadlines. */
  launchDate: z.iso.date().optional(),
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

/** The stages of a meeting as its chat shows them: the rounds 1 to 4. */
export const MEETING_STAGES = ['reading', 'ideas', 'debate', 'closing'] as const
export type MeetingStage = (typeof MEETING_STAGES)[number]
/** Where a stage stands; `skipped` is a round the owner ended the meeting before. */
export type StageState = 'done' | 'current' | 'pending' | 'skipped'

export type Verdict = 'support' | 'challenge'

/** A teammate's support or challenge of an idea, from a reply in the debate. */
export type ThreadReaction = { handle: string; name: string; verdict: Verdict }

/** An idea card in the chat. */
export type ThreadIdea = {
  id: string
  by: string
  title: string
  pitch: CitedView
  /** The metric the idea aims at, its baseline and target, as the project's language writes them. */
  metricLabel: string | null
  baselineFact: string | null
  baselineText: string | null
  targetText: string | null
  reactions: ThreadReaction[]
  dismissed: boolean
}

/** What a reply in the debate answers: the idea, quoted. */
export type ThreadQuote = {
  ideaId: string
  by: string
  byName: string
  title: string
  verdict: Verdict
}

/** One entry of a meeting's chat, in the order it happened. */
export type ThreadItem =
  | { kind: 'stage'; key: string; stage: MeetingStage; at: string }
  | {
      kind: 'bot'
      key: string
      handle: string
      name: string
      at: string
      round: MeetingRound
      text: CitedView
      /** A reply of the debate quotes the idea it answers. */
      replyTo: ThreadQuote | null
      ideas: ThreadIdea[]
    }
  | {
      kind: 'missed'
      key: string
      handle: string
      name: string
      at: string
      round: MeetingRound | 0
      state: Exclude<TurnState, 'done'>
      error: string | null
    }
  | { kind: 'owner'; key: string; id: string; at: string; text: string; mentions: string[] }
  | {
      kind: 'answer'
      key: string
      handle: string
      name: string
      at: string
      messageId: string
      text: CitedView
    }
  | {
      kind: 'closing'
      key: string
      handle: string
      name: string
      at: string
      text: CitedView
      actions: MeetingActionView[]
    }
  | { kind: 'ended'; key: string; at: string }

/** An idea as the rail lists it while the actions take shape. */
export type ShapingIdea = {
  id: string
  by: string
  title: string
  support: number
  challenge: number
  dismissed: boolean
}

/** What the chat shows around the thread while the meeting runs. */
export type MeetingLive = {
  stages: Record<MeetingStage, StageState>
  /** The bots whose turn in the current round, or whose answer to the owner, is still missing. */
  typing: { handle: string; name: string }[]
  questionsLeft: number
  questionsMax: number
  endRequested: boolean
  /** The owner may still write, dismiss an idea or end the meeting. */
  open: boolean
  canDismiss: boolean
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
    /** The tokens the provider reported for the meeting's calls, cache reads left out. */
    inputTokens: number
    outputTokens: number
    startedAt: string | null
    summary: CitedView | null
  }
  /** Each seat, with the bot's face when the bot still exists, so the chat shows its avatar. */
  participants: {
    handle: string
    name: string
    role: 'convener' | 'guest'
    face: { handle: string; stage: string; preset: boolean; look: BotLook | null } | null
  }[]
  pack: {
    results: { ref: string; query: Record<string, unknown>; result: MetricResult; readAt: string }[]
    facts: MeetingFactView[]
    missing: { source: string; reason: string }[]
  }
  /** The chat, in order: stages, messages, idea cards, the owner and the closing. */
  thread: ThreadItem[]
  live: MeetingLive
  /** The fact ids the chat cited so far, in the order they were first cited. */
  cited: string[]
  shaping: ShapingIdea[]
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
