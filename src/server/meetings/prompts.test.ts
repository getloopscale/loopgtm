import { describe, expect, it } from 'vitest'

import { AGENDAS } from './agendas'
import { MeetingValidator } from './citations'
import { overviewResult } from './pack/overview'
import { meetingSystemPrompt, roundMessage, type Speaker } from './prompts'
import { testOverview } from './test-kit'

const BOT: Speaker = {
  handle: 'scout',
  name: 'Scout',
  role: 'Finds what is moving in the market',
  voice: 'Curious and quick.',
  instructions: 'Watch the news.',
}

const entries = [
  {
    ref: 'q1',
    origin: { kind: 'overview' as const },
    result: overviewResult(testOverview()),
    readAt: new Date(),
  },
]
const validator = new MeetingValidator({ entries, facts: [], known: '', language: 'en' })

function message(over: Partial<Parameters<typeof roundMessage>[0]> = {}) {
  return roundMessage({
    bot: BOT,
    round: 1,
    agenda: AGENDAS['content-brainstorm'],
    entries,
    missing: [],
    trackable: ['q1.last.visits'],
    domain: ['q1'],
    context: null,
    said: [],
    bench: validator.bench,
    language: 'en',
    ...over,
  })
}

describe('the opening round of a meeting', () => {
  const system = meetingSystemPrompt({
    bot: BOT,
    projectName: 'Acme',
    agenda: AGENDAS['content-brainstorm'],
    round: 1,
    language: 'en',
  })

  it('asks each bot to open with the one number of its domain that matters most, and why', () => {
    expect(system).toMatch(/the ONE number in your domain that matters most/)
    expect(system).toMatch(/in your own words/)
    expect(system).toMatch(/never start with a set phrase/)
    expect(system).toMatch(/why it matters/)
  })

  it('asks for it said to the table, as a person speaks in a meeting, never as a report', () => {
    expect(system).toMatch(/to the table/)
    expect(system).toMatch(/the way a person speaks in a meeting/)
    expect(system).toMatch(/not a report/)
    expect(system).toMatch(/at most 3 short sentences/)
  })

  it('names the results of its domain to pick that number from', () => {
    expect(message()).toMatch(/## Your domain\nPick the one number that matters most from: q1\./)
  })
})

describe('the strategy documents in a meeting', () => {
  const documents = [
    {
      kind: 'content-strategy' as const,
      title: 'Content strategy',
      text: 'Plan: one guide a week on late payments.',
      cut: false,
    },
  ]

  it('gives every bot the document, marked as context it cannot cite', () => {
    const text = message({ documents })
    expect(text).toContain('## Strategy documents (context: read them, never cite them)')
    expect(text).toContain('### Content strategy\nPlan: one guide a week on late payments.')
  })

  it('says when a document was cut to the cap', () => {
    expect(message({ documents: [{ ...documents[0]!, cut: true }] })).toMatch(
      /### Content strategy \(cut to its first \d+ characters\)/,
    )
  })
})

describe('the launch date in a meeting', () => {
  it('tells the closing bot the launch date and the longest deadline it allows', () => {
    const text = message({ round: 4, launch: { date: '2026-12-20', maxDeadlineDays: 22 } })
    expect(text).toContain('## The launch')
    expect(text).toContain('2026-12-20')
    expect(text).toContain('at most 22 days')
  })
})
