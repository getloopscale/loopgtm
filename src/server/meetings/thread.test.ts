import { describe, expect, it } from 'vitest'

import type { CitedView } from '../../shared/meetings'
import type { meetingMessages } from '../db/schema'
import { buildThread, citedFacts, liveOf, shapingIdeas, type ThreadInput } from './thread'
import type { StoredTurn } from './turns'

const at = (minute: number) => new Date(Date.UTC(2026, 11, 12, 15, minute))

let ids = 0
function turn(
  round: number,
  handle: string,
  minute: number,
  payload: unknown,
  over: Partial<StoredTurn> = {},
): StoredTurn {
  ids += 1
  return {
    id: `t${ids}`,
    meetingId: 'm1',
    round,
    handle,
    state: 'done',
    template: null,
    payload,
    cited: [],
    error: null,
    model: 'fake',
    cost: 0,
    messageId: null,
    createdAt: at(minute),
    ...over,
  }
}

function message(
  id: string,
  minute: number,
  text: string,
  mentions: string[] = [],
): typeof meetingMessages.$inferSelect {
  return {
    id,
    meetingId: 'm1',
    text,
    mentions,
    answerClaimedAt: null,
    answerTurn: null,
    sourceKey: null,
    createdAt: at(minute),
  }
}

/** A template "cited" the simple way: each [[fact]] becomes one citation of it. */
function cite(template: string): CitedView {
  const citations = [...template.matchAll(/\[\[(q\d+)\.([a-z0-9_]+)\.([a-z0-9_]+)\]\]/g)].map(
    (m) => ({ result: m[1]!, at: m[2]!, column: m[3]!, text: '49' }),
  )
  return { parts: [{ kind: 'text', markdown: template }], citations }
}

const idea = (title: string) => ({
  title,
  pitch: 'Visits at [[q1.last.visits]] can grow.',
  baseline: { fact: 'q1.last.visits', value: 49 },
  target: 60,
})

const TURNS: StoredTurn[] = [
  turn(1, 'gauge', 6, { message: 'Visits fell to [[q1.last.visits]].' }),
  turn(1, 'atlas', 6, { message: 'Google showed us [[q2.last.impressions]] times.' }),
  turn(2, 'atlas', 8, { message: 'My proposal:', ideas: [idea('Fix the titles')] }),
  turn(2, 'gauge', 8, { message: 'And mine:', ideas: [idea('Post on X')] }),
  turn(3, 'gauge', 9, {
    critiques: [
      { idea: 'atlas-1', verdict: 'challenge', message: '@atlas, check [[q2.last.impressions]].' },
    ],
  }),
  turn(3, 'atlas', 9, {
    critiques: [{ idea: 'gauge-1', verdict: 'support', message: 'Yes, [[q1.last.visits]].' }],
  }),
]

function input(over: Partial<ThreadInput> = {}): ThreadInput {
  return {
    meeting: {
      state: 'running',
      round: 3,
      language: 'en',
      endRequestedAt: null,
      dismissedIdeas: [],
      questionsUsed: 1,
    },
    seats: [
      { handle: 'gauge', name: 'Gauge', role: 'convener' },
      { handle: 'atlas', name: 'Atlas', role: 'guest' },
      { handle: 'relay', name: 'Relay', role: 'guest' },
    ],
    turns: TURNS,
    messages: [message('o1', 7, 'The peak was the launch. @atlas which pages?', ['atlas'])],
    actions: [],
    facts: new Map([
      ['q1.last.visits', { label: 'visits, last 7 days', value: 49, unit: 'count', signed: false }],
    ]),
    cite,
    ...over,
  }
}

describe('the thread of a meeting', () => {
  it('holds the stages in order, each before the first message of its round', () => {
    const thread = buildThread(input())
    expect(thread.filter((i) => i.kind === 'stage').map((i) => i.stage)).toEqual([
      'reading',
      'ideas',
      'debate',
    ])
    expect(thread.map((i) => (i.kind === 'stage' ? i.stage : i.kind))).toEqual([
      'reading',
      'bot',
      'bot',
      'owner',
      'ideas',
      'bot',
      'bot',
      'debate',
      'bot',
      'bot',
    ])
  })

  it("turns the debate's replies into reactions on the idea cards", () => {
    const cards = buildThread(input()).flatMap((i) => (i.kind === 'bot' ? i.ideas : []))
    expect(cards.map((c) => [c.id, c.reactions])).toEqual([
      ['atlas-1', [{ handle: 'gauge', name: 'Gauge', verdict: 'challenge' }]],
      ['gauge-1', [{ handle: 'atlas', name: 'Atlas', verdict: 'support' }]],
    ])
    expect(cards[0]).toMatchObject({
      metricLabel: 'visits, last 7 days',
      baselineText: '49',
      targetText: '60',
    })
  })

  it('shows each reply as a message quoting the idea it answers', () => {
    const replies = buildThread(input()).filter((i) => i.kind === 'bot' && i.round === 3)
    expect(replies.map((r) => (r.kind === 'bot' ? r.replyTo : null))).toEqual([
      {
        ideaId: 'atlas-1',
        by: 'atlas',
        byName: 'Atlas',
        title: 'Fix the titles',
        verdict: 'challenge',
      },
      { ideaId: 'gauge-1', by: 'gauge', byName: 'Gauge', title: 'Post on X', verdict: 'support' },
    ])
  })

  it("places the owner's message and the answer it got by time", () => {
    const answer = turn(
      0,
      'atlas',
      7,
      { message: 'Only the total, [[q1.last.visits]].' },
      {
        messageId: 'o1',
        createdAt: new Date(at(7).getTime() + 30_000),
      },
    )
    const thread = buildThread(input({ turns: [...TURNS, answer] }))
    const kinds = thread.map((i) => (i.kind === 'stage' ? i.stage : i.kind))
    expect(kinds.slice(2, 6)).toEqual(['bot', 'owner', 'answer', 'ideas'])
  })

  it('marks a dismissed idea where the rail lists the ideas', () => {
    const thread = buildThread(
      input({ meeting: { ...input().meeting, dismissedIdeas: ['atlas-1'] } }),
    )
    expect(shapingIdeas(thread)).toEqual([
      {
        id: 'atlas-1',
        by: 'atlas',
        title: 'Fix the titles',
        support: 0,
        challenge: 1,
        dismissed: true,
      },
      {
        id: 'gauge-1',
        by: 'gauge',
        title: 'Post on X',
        support: 1,
        challenge: 0,
        dismissed: false,
      },
    ])
  })

  it('lists the facts cited so far, once each, in the order they first appear', () => {
    expect(citedFacts(buildThread(input()))).toEqual(['q1.last.visits', 'q2.last.impressions'])
  })
})

describe('the live state of a meeting', () => {
  it('marks the stages done, current and pending, and who is still typing', () => {
    const live = liveOf(input())
    expect(live.stages).toEqual({
      reading: 'done',
      ideas: 'done',
      debate: 'current',
      closing: 'pending',
    })
    // Relay has not replied in the debate; Atlas still owes the owner an answer.
    expect(live.typing.map((t) => t.handle)).toEqual(['relay', 'atlas'])
    expect(live.questionsLeft).toBe(2)
  })

  it('shows a round the owner ended the meeting before as skipped once it closes', () => {
    const live = liveOf(
      input({
        meeting: { ...input().meeting, state: 'closed', round: 4, endRequestedAt: at(8) },
        turns: [...TURNS.filter((t) => t.round < 3), turn(4, 'gauge', 10, { message: 'Done.' })],
        messages: [],
      }),
    )
    expect(live.stages).toEqual({
      reading: 'done',
      ideas: 'done',
      debate: 'skipped',
      closing: 'done',
    })
    expect(live.typing).toEqual([])
    expect(live.open).toBe(false)
  })
})
