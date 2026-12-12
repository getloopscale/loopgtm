import { describe, expect, it } from 'vitest'

import { asSpeaker, closingText, postsAsBotIn, turnText, type TurnContext } from './slack-render'
import type { StoredTurn } from './turns'

function turn(over: Partial<StoredTurn>): StoredTurn {
  return {
    id: 't1',
    meetingId: 'm1',
    round: 1,
    handle: 'atlas',
    state: 'done',
    template: null,
    payload: null,
    cited: [],
    error: null,
    model: 'fake/model',
    cost: 0,
    messageId: null,
    createdAt: new Date('2026-12-12T10:00:00Z'),
    ...over,
  }
}

const IDEAS = turn({
  id: 't-ideas',
  round: 2,
  handle: 'atlas',
  payload: {
    message: 'Two ideas from the visits.',
    ideas: [
      {
        title: 'Publish one more guide a week',
        pitch: 'Guides bring visits.',
        baseline: { fact: 'q1.last.visits', value: 49 },
        target: 60,
      },
    ],
  },
})

function context(turns: StoredTurn[], questions: [string, string][] = []): TurnContext {
  return {
    language: 'en',
    bench: { result: () => undefined, charts: [] },
    facts: new Map([
      ['q1.last.visits', { label: 'Visits, last 7 days', value: 49, unit: 'count', signed: false }],
    ]),
    turns,
    questions: new Map(questions),
  }
}

describe('a meeting turn in Slack', () => {
  it('writes an idea as a block with its title and its metric from the baseline to the target', () => {
    const text = turnText(IDEAS, context([IDEAS]))

    expect(text).toBe(
      'Two ideas from the visits.\n\n> *Publish one more guide a week*\n> Visits, last 7 days: *49* → *60*',
    )
  })

  it('writes a critique as a reply that quotes the title of the idea it answers', () => {
    const critique = turn({
      id: 't-critique',
      round: 3,
      handle: 'gauge',
      payload: {
        critiques: [{ idea: 'atlas-1', verdict: 'challenge', message: 'One guide is too slow.' }],
      },
    })

    const text = turnText(critique, context([IDEAS, critique]))

    expect(text).toBe('> Publish one more guide a week\nI challenge it: One guide is too slow.')
  })

  it("quotes the owner's question above a bot's answer", () => {
    const answer = turn({
      round: 0,
      messageId: 'msg1',
      payload: { message: 'The pricing page gets most of them.' },
    })

    const text = turnText(answer, context([answer], [['msg1', '@atlas which pages?']]))

    expect(text).toBe('> @atlas which pages?\nThe pricing page gets most of them.')
  })

  it('shows neither the synthesis nor a round turn that gave no answer', () => {
    expect(turnText(turn({ round: 4, payload: { message: 'Done.' } }), context([]))).toBeNull()
    expect(turnText(turn({ state: 'refused', error: 'no answer' }), context([]))).toBeNull()
  })
})

describe('who a meeting message is posted as', () => {
  it("posts as the bot in a channel and as the app in a person's direct messages", () => {
    expect(postsAsBotIn('C0123')).toBe(true)
    expect(postsAsBotIn('G0123')).toBe(true)
    expect(postsAsBotIn('U0123')).toBe(false)
    expect(postsAsBotIn('W0123')).toBe(false)
    expect(postsAsBotIn('D0123')).toBe(false)
  })

  it("uses the bot's own name and face when the app may post as the bot", () => {
    const post = asSpeaker({ name: 'Atlas', iconUrl: 'https://p.example/a.png' }, 'Hi.', true)

    expect(post).toEqual({
      text: 'Hi.',
      persona: { username: 'Atlas', iconUrl: 'https://p.example/a.png' },
    })
  })

  it('falls back to the app, opening the text with the bot name in bold', () => {
    const post = asSpeaker({ name: 'Atlas', iconUrl: 'https://p.example/a.png' }, 'Hi.', false)

    expect(post).toEqual({ text: '*Atlas*: Hi.' })
  })
})

describe('the closing message in Slack', () => {
  it('lists each action with its owner and numbers, and sends approval to the queue', () => {
    const text = closingText({
      agenda: 'weekly-diagnosis',
      summary: 'Visits fell to *49*.',
      actions: [
        {
          rank: 1,
          title: 'Run an SEO audit',
          ownerHandle: 'atlas',
          metricLabel: 'Visits, last 7 days',
          baselineText: '49',
          targetText: '60',
          queued: true,
        },
      ],
      queueLink: 'https://p.example/queue',
      meetingLink: 'https://p.example/meetings?project=p&meeting=m',
    })

    expect(text).toContain('1. *Run an SEO audit*, @atlas: Visits, last 7 days *49* → *60*')
    expect(text).toContain('Approve or skip each one in the queue: https://p.example/queue')
  })
})
