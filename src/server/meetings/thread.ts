/**
 * A meeting as one chat thread: the stages in order, each bot message, the idea cards with the
 * support and challenge the debate gave them, what the owner wrote and the answers, and the closing
 * message with its actions. The owner's messages are placed by time between the bots'. Pure: the
 * caller reads the rows and says how a template is cited.
 */
import { formatValue, type Unit } from '../../shared/analysis'
import {
  ACTIVE_MEETING_STATES,
  MEETING_STAGES,
  type CitedView,
  type MeetingActionView,
  type MeetingLive,
  type MeetingRound,
  type MeetingStage,
  type MeetingState,
  type ShapingIdea,
  type StageState,
  type ThreadIdea,
  type ThreadItem,
} from '../../shared/meetings'
import type { meetingMessages } from '../db/schema'
import { MAX_OWNER_QUESTIONS } from './caps'
import {
  ideasMessageOf,
  ideasOf,
  messageOf,
  repliesOf,
  type StoredReply,
  type StoredTurn,
} from './turns'

type MessageRow = typeof meetingMessages.$inferSelect

/** What a fact of the pack needs to be written on an idea card. */
export type FactInfo = { label: string; value: number; unit: Unit | 'percent'; signed: boolean }

export type ThreadInput = {
  meeting: {
    state: MeetingState
    round: number
    language: string
    endRequestedAt: Date | null
    dismissedIdeas: readonly string[]
    questionsUsed: number
  }
  seats: readonly { handle: string; name: string; role: 'convener' | 'guest' }[]
  turns: readonly StoredTurn[]
  messages: readonly MessageRow[]
  actions: readonly MeetingActionView[]
  facts: ReadonlyMap<string, FactInfo>
  /** A template with its number tokens, as the page shows it. */
  cite: (template: string) => CitedView
}

const STAGE_OF: Record<MeetingRound, MeetingStage> = {
  1: 'reading',
  2: 'ideas',
  3: 'debate',
  4: 'closing',
}

const iso = (d: Date) => d.toISOString()

/** The fact id a citation names: `<result>.<at>.<column>`. */
const factId = (c: { result: string; at: string; column: string }) =>
  `${c.result}.${c.at}.${c.column}`

function roundOf(n: number): MeetingRound | null {
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : null
}

function ideaCards(
  input: ThreadInput,
  turn: StoredTurn,
  replies: readonly StoredReply[],
  name: (handle: string) => string,
): ThreadIdea[] {
  const { language } = input.meeting
  return ideasOf([turn]).map((idea) => {
    const fact = idea.baseline ? input.facts.get(idea.baseline.fact) : undefined
    const written = (value: number | undefined) =>
      value === undefined || !fact ? null : formatValue(value, fact.unit, language, false)
    return {
      id: idea.id,
      by: idea.by,
      title: idea.title,
      pitch: input.cite(idea.pitch),
      metricLabel: fact?.label ?? null,
      baselineFact: idea.baseline?.fact ?? null,
      // The card writes the fact's own value: the model's copy of it may be rounded.
      baselineText: fact ? formatValue(fact.value, fact.unit, language, fact.signed) : null,
      targetText: written(idea.target),
      reactions: replies
        .filter((r) => r.idea === idea.id)
        .map((r) => ({ handle: r.by, name: name(r.by), verdict: r.verdict })),
      dismissed: input.meeting.dismissedIdeas.includes(idea.id),
    }
  })
}

/** The bots' part of the thread, round by round, each round under its stage. */
function botItems(input: ThreadInput, name: (handle: string) => string): ThreadItem[] {
  const turns = input.turns
    .filter((t) => t.messageId === null && roundOf(t.round) !== null)
    .sort((a, b) => a.round - b.round || a.createdAt.getTime() - b.createdAt.getTime())
  const replies = repliesOf(input.turns)
  const ideas = ideasOf(input.turns)
  const items: ThreadItem[] = []
  let stage: MeetingStage | null = null
  for (const turn of turns) {
    const round = roundOf(turn.round)!
    const at = iso(turn.createdAt)
    if (STAGE_OF[round] !== stage) {
      stage = STAGE_OF[round]
      items.push({ kind: 'stage', key: `stage-${stage}`, stage, at })
    }
    const who = { handle: turn.handle, name: name(turn.handle), at }
    if (turn.state !== 'done') {
      items.push({
        kind: 'missed',
        key: `turn-${turn.id}`,
        ...who,
        round,
        state: turn.state,
        error: turn.error,
      })
      continue
    }
    if (round === 2) {
      items.push({
        kind: 'bot',
        key: `turn-${turn.id}`,
        ...who,
        round,
        text: input.cite(ideasMessageOf(turn)),
        replyTo: null,
        ideas: ideaCards(input, turn, replies, name),
      })
    } else if (round === 3) {
      replies
        .filter((r) => r.turn.id === turn.id)
        .forEach((reply, i) => {
          const idea = ideas.find((x) => x.id === reply.idea)
          items.push({
            kind: 'bot',
            key: `turn-${turn.id}-${i}`,
            ...who,
            round,
            text: input.cite(reply.message),
            replyTo: {
              ideaId: reply.idea,
              by: idea?.by ?? '',
              byName: idea ? name(idea.by) : '',
              title: idea?.title ?? reply.idea,
              verdict: reply.verdict,
            },
            ideas: [],
          })
        })
    } else if (round === 4) {
      items.push({
        kind: 'closing',
        key: `turn-${turn.id}`,
        ...who,
        text: input.cite(messageOf(turn)),
        actions: [...input.actions],
      })
    } else {
      items.push({
        kind: 'bot',
        key: `turn-${turn.id}`,
        ...who,
        round,
        text: input.cite(messageOf(turn)),
        replyTo: null,
        ideas: [],
      })
    }
  }
  return items
}

/** What the owner did: the messages, the answers they got, and the end, each at its time. */
function ownerItems(input: ThreadInput, name: (handle: string) => string): ThreadItem[] {
  const items: ThreadItem[] = []
  for (const message of input.messages) {
    items.push({
      kind: 'owner',
      key: `message-${message.id}`,
      id: message.id,
      at: iso(message.createdAt),
      text: message.text,
      mentions: message.mentions,
    })
    const answer = input.turns.find((t) => t.messageId === message.id)
    if (!answer) continue
    const who = { handle: answer.handle, name: name(answer.handle), at: iso(answer.createdAt) }
    items.push(
      answer.state === 'done'
        ? {
            kind: 'answer',
            key: `answer-${answer.id}`,
            ...who,
            messageId: message.id,
            text: input.cite(messageOf(answer)),
          }
        : {
            kind: 'missed',
            key: `answer-${answer.id}`,
            ...who,
            round: 0,
            state: answer.state,
            error: answer.error,
          },
    )
  }
  if (input.meeting.endRequestedAt) {
    items.push({ kind: 'ended', key: 'ended', at: iso(input.meeting.endRequestedAt) })
  }
  return items.sort((a, b) => a.at.localeCompare(b.at))
}

/** Two lists in time order made one; on a tie the bots' entry comes first. */
function merge(bots: readonly ThreadItem[], owner: readonly ThreadItem[]): ThreadItem[] {
  const out: ThreadItem[] = []
  let j = 0
  for (const item of bots) {
    while (j < owner.length && owner[j]!.at < item.at) out.push(owner[j++]!)
    out.push(item)
  }
  return [...out, ...owner.slice(j)]
}

export function buildThread(input: ThreadInput): ThreadItem[] {
  const names = new Map(input.seats.map((s) => [s.handle, s.name]))
  const name = (handle: string) => names.get(handle) ?? handle
  return merge(botItems(input, name), ownerItems(input, name))
}

/** The fact ids a thread cites, in the order they first appear. */
export function citedFacts(thread: readonly ThreadItem[]): string[] {
  const seen = new Set<string>()
  const add = (text: CitedView) => text.citations.forEach((c) => seen.add(factId(c)))
  for (const item of thread) {
    if (item.kind === 'bot') {
      add(item.text)
      item.ideas.forEach((idea) => add(idea.pitch))
    } else if (item.kind === 'answer' || item.kind === 'closing') {
      add(item.text)
    }
  }
  return [...seen]
}

/** The ideas with how many teammates supported and challenged each, for the rail. */
export function shapingIdeas(thread: readonly ThreadItem[]): ShapingIdea[] {
  return thread.flatMap((item) =>
    item.kind === 'bot'
      ? item.ideas.map((idea) => ({
          id: idea.id,
          by: idea.by,
          title: idea.title,
          support: idea.reactions.filter((r) => r.verdict === 'support').length,
          challenge: idea.reactions.filter((r) => r.verdict === 'challenge').length,
          dismissed: idea.dismissed,
        }))
      : [],
  )
}

/** The stage bar, the typing indicators and what the owner may still do. */
export function liveOf(input: ThreadInput): MeetingLive {
  const { meeting } = input
  const active = ACTIVE_MEETING_STATES.includes(meeting.state)
  const rounds = input.turns.filter((t) => t.messageId === null)
  const had = (round: MeetingRound) => rounds.some((t) => t.round === round)
  const current: MeetingRound | null =
    meeting.state === 'running'
      ? (roundOf(meeting.round) ?? 1)
      : meeting.state === 'synthesizing'
        ? 4
        : meeting.state === 'preparing'
          ? 1
          : null
  const stages = Object.fromEntries(
    MEETING_STAGES.map((stage, i) => {
      const round = (i + 1) as MeetingRound
      let state: StageState
      if (current !== null) {
        state =
          round === current
            ? 'current'
            : round > current
              ? 'pending'
              : had(round)
                ? 'done'
                : 'skipped'
      } else if (meeting.state === 'closed') {
        state = had(round) ? 'done' : 'skipped'
      } else {
        state = had(round) ? 'done' : 'pending'
      }
      return [stage, state]
    }),
  ) as Record<MeetingStage, StageState>
  const seat = (handle: string) => ({
    handle,
    name: input.seats.find((s) => s.handle === handle)?.name ?? handle,
  })
  const typing: { handle: string; name: string }[] = []
  if (meeting.state === 'running' && current !== null && current <= 3) {
    for (const s of input.seats) {
      if (!rounds.some((t) => t.round === current && t.handle === s.handle))
        typing.push(seat(s.handle))
    }
  } else if (meeting.state === 'synthesizing' && !had(4)) {
    const convener = input.seats.find((s) => s.role === 'convener') ?? input.seats[0]
    if (convener) typing.push(seat(convener.handle))
  }
  for (const message of input.messages) {
    const asked = message.mentions[0]
    if (!asked || input.turns.some((t) => t.messageId === message.id)) continue
    if (!typing.some((t) => t.handle === asked)) typing.push(seat(asked))
  }
  return {
    stages,
    typing,
    questionsLeft: Math.max(0, MAX_OWNER_QUESTIONS - meeting.questionsUsed),
    questionsMax: MAX_OWNER_QUESTIONS,
    endRequested: meeting.endRequestedAt !== null,
    open: active,
    canDismiss: active && meeting.state !== 'synthesizing',
  }
}
