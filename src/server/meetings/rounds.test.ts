import { createResultCapture } from 'loopzero-agents'
import { describe, expect, it } from 'vitest'
import type { z } from 'zod'

import type { Column, MetricResult } from '../../shared/analysis'
import { seriesStats } from '../analysis/catalog'
import { MeetingValidator } from './citations'
import { packFacts, type PackEntry } from './pack/facts'
import {
  critiqueSchema,
  ideasSchema,
  iceOf,
  rankActions,
  readingSchema,
  synthesisSchema,
} from './rounds'

const TODAY = '2026-12-12'

function weekly(visits: [number, number], position: [number, number]): MetricResult {
  const columns: Column[] = [
    { key: 'period', label: 'period', role: 'dimension', unit: 'text' },
    { key: 'visits', label: 'visits', role: 'measure', unit: 'count' },
    { key: 'position', label: 'position', role: 'measure', unit: 'position', lowerIsBetter: true },
  ]
  const rows = [
    { period: 'previous 7 days', visits: visits[0], position: position[0] },
    { period: 'last 7 days', visits: visits[1], position: position[1] },
  ]
  return {
    metric: 'overview',
    title: 'Overview',
    definition: '',
    source: 'the Overview',
    from: '2026-11-28',
    to: '2026-12-11',
    columns,
    rows,
    stats: seriesStats(columns, rows),
    notes: [],
  }
}

/** q1: visits 700 then 812, position 9 then 8. q2: the same shape, read long ago, so stale. */
function validator(language = 'en') {
  const entries: PackEntry[] = [
    {
      ref: 'q1',
      origin: { kind: 'overview' },
      result: weekly([700, 812], [9, 8]),
      readAt: new Date(),
    },
    {
      ref: 'q2',
      origin: { kind: 'overview' },
      result: { ...weekly([1500, 1812], [5, 4]), to: '2026-10-01' },
      readAt: new Date(),
    },
  ]
  const facts = entries.flatMap((e) =>
    packFacts(e, { today: TODAY, maxAgeDays: e.ref === 'q2' ? 14 : undefined }),
  )
  return new MeetingValidator({ entries, facts, known: 'What moved most?', language })
}

/** The messages a schema refuses a value with, joined. */
function refusal(schema: z.ZodType, value: unknown): string {
  const parsed = schema.safeParse(value)
  if (parsed.success) return ''
  return parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n')
}

const PROSE = 'Visits rose to [[q1.last.visits]] from [[q1.previous.visits]] in a week.'

describe('a reading', () => {
  it('refuses a fact id the pack does not hold, naming it and the usable ids', () => {
    const message = refusal(readingSchema(validator()), {
      statement: 'Visits rose to [[q9.last.visits]] last week, which is what matters most.',
    })
    expect(message).toContain('[[q9.last.visits]] is not in the pack')
    expect(message).toContain('q1.last.visits')
  })

  it('refuses a number no fact holds, naming it', () => {
    const message = refusal(readingSchema(validator()), {
      statement: `${PROSE} The target should be 1200 visits by the end of the month.`,
    })
    expect(message).toContain('1200')
    expect(message).toContain('no fact holds')
  })

  it("accepts a fact's own value typed in English", () => {
    expect(
      refusal(readingSchema(validator()), {
        statement: `${PROSE} So 812 visits, and q2 had 1,812 before it went stale.`,
      }),
    ).toBe('')
  })

  it("accepts a fact's own value typed the Portuguese way", () => {
    expect(
      refusal(readingSchema(validator('pt-BR')), {
        statement: `${PROSE} Antes eram 1.812 visitas, segundo o pacote de dados.`,
      }),
    ).toBe('')
  })

  it('refuses a statement that cites no fact', () => {
    const message = refusal(readingSchema(validator()), {
      statement: 'Traffic looks healthy overall and nothing needs to change this week.',
    })
    expect(message).toContain('cites no fact')
  })
})

const idea = (over: Record<string, unknown> = {}) => ({
  title: 'Fix the pricing page title',
  pitch: `${PROSE} A clearer title wins the clicks back.`,
  baseline: { fact: 'q1.last.visits', value: 812 },
  target: 1000,
  ...over,
})

describe('an idea', () => {
  it('passes with a trackable baseline of the right value and a better target', () => {
    expect(refusal(ideasSchema(validator()), { ideas: [idea()] })).toBe('')
  })

  it('refuses a baseline value that is not the fact value, naming both numbers', () => {
    const message = refusal(ideasSchema(validator()), {
      ideas: [idea({ baseline: { fact: 'q1.last.visits', value: 900 } })],
    })
    expect(message).toContain('812')
    expect(message).toContain('900')
  })

  it('refuses a pitch that cites no fact', () => {
    const message = refusal(ideasSchema(validator()), {
      ideas: [idea({ pitch: 'A clearer title wins the clicks back from the competitors.' })],
    })
    expect(message).toMatch(/ideas\.0\.pitch: .*cites no fact/)
  })

  it('refuses a target equal to the baseline', () => {
    expect(refusal(ideasSchema(validator()), { ideas: [idea({ target: 812 })] })).toMatch(/target/)
  })

  it('refuses a Google position target worse than the baseline', () => {
    const message = refusal(ideasSchema(validator()), {
      ideas: [idea({ baseline: { fact: 'q1.last.position', value: 8 }, target: 12 })],
    })
    expect(message).toContain('lower is better')
  })

  it('refuses a target more than 3 times the baseline', () => {
    const message = refusal(ideasSchema(validator()), { ideas: [idea({ target: 3000 })] })
    expect(message).toContain('3 times')
  })

  it('refuses a baseline on a single row, listing the trackable ids', () => {
    const message = refusal(ideasSchema(validator()), {
      ideas: [idea({ baseline: { fact: 'q1.2.visits', value: 812 } })],
    })
    expect(message).toContain('cannot be a baseline')
    expect(message).toContain('q1.last.visits')
  })

  it('refuses a baseline on a stale fact', () => {
    const message = refusal(ideasSchema(validator()), {
      ideas: [idea({ baseline: { fact: 'q2.last.visits', value: 1812 }, target: 2000 })],
    })
    expect(message).toContain('stale')
  })
})

const IDEAS = [
  { id: 'atlas-1', by: 'atlas' },
  { id: 'gauge-1', by: 'gauge' },
]
const critique = (over: Record<string, unknown> = {}) => ({
  idea: 'atlas-1',
  verdict: 'challenge',
  argument: `Position moved to [[q1.last.position]], so the title is not the cause.`,
  ...over,
})

describe('a critique', () => {
  const schema = () => critiqueSchema(validator(), { critic: 'gauge', ideas: IDEAS })

  it("passes on a teammate's idea with a cited argument", () => {
    expect(refusal(schema(), { critiques: [critique()] })).toBe('')
  })

  it("refuses a critique of the critic's own idea", () => {
    expect(refusal(schema(), { critiques: [critique({ idea: 'gauge-1' })] })).toContain(
      'your own idea',
    )
  })

  it('refuses an idea id that does not exist', () => {
    expect(refusal(schema(), { critiques: [critique({ idea: 'quill-7' })] })).toContain('atlas-1')
  })

  it('refuses a third critique', () => {
    expect(refusal(schema(), { critiques: [critique(), critique(), critique()] })).not.toBe('')
  })

  it('refuses an argument that cites no fact', () => {
    expect(
      refusal(schema(), {
        critiques: [critique({ argument: 'The title is not what keeps people away.' })],
      }),
    ).toContain('cites no fact')
  })
})

const TEAM = [
  { handle: 'quill', tasks: ['x-posts', 'linkedin-posts'] },
  { handle: 'atlas', tasks: ['seo-audit', 'crawl'] },
]
const action = (over: Record<string, unknown> = {}) => ({
  title: 'Rewrite the pricing page title',
  owner: 'atlas',
  baseline: { fact: 'q1.last.visits', value: 812 },
  target: 950,
  deadline_days: 14,
  impact: 7,
  confidence: 6,
  ease: 8,
  kickoff: { kind: 'task', task: 'seo-audit' },
  rationale: `Visits stand at [[q1.last.visits]]; the audit finds what holds them back.`,
  from_ideas: ['atlas-1'],
  ...over,
})
const synthesis = (actions: unknown[], summary = `We read ${'[[q1.last.visits]]'} visits.`) => ({
  summary: `${summary} The team agreed on what to do first this week.`,
  actions,
})

describe('a synthesis', () => {
  const schema = () => synthesisSchema(validator(), { team: TEAM, ideas: IDEAS })

  it('passes with a cited summary and one valid action', () => {
    expect(refusal(schema(), synthesis([action()]))).toBe('')
  })

  it('refuses a synthesis with no action', () => {
    expect(refusal(schema(), synthesis([]))).not.toBe('')
  })

  it("refuses a kickoff task outside the owner's tasks, naming its tasks", () => {
    const message = refusal(
      schema(),
      synthesis([action({ owner: 'quill', kickoff: { kind: 'task', task: 'seo-audit' } })]),
    )
    expect(message).toContain('x-posts, linkedin-posts')
  })

  it('refuses an owner that is not an enabled teammate', () => {
    const message = refusal(schema(), synthesis([action({ owner: 'pixel' })]))
    expect(message).toContain('@pixel')
    expect(message).toContain('@quill')
  })

  it('refuses a rationale that cites no fact', () => {
    const message = refusal(
      schema(),
      synthesis([action({ rationale: 'The audit finds what holds the visits back this time.' })]),
    )
    expect(message).toMatch(/actions\.0\.rationale: .*cites no fact/)
  })

  it('refuses a summary that cites no fact', () => {
    const message = refusal(schema(), synthesis([action()], 'We read the numbers.'))
    expect(message).toMatch(/summary: .*cites no fact/)
  })

  it('refuses an idea carried out by two actions, since each direction is one action', () => {
    const message = refusal(
      schema(),
      synthesis([action(), action({ title: 'Audit the blog titles', from_ideas: ['atlas-1'] })]),
    )
    expect(message).toMatch(/actions\.1\.from_ideas: atlas-1 is already carried out by action 1/)
  })

  it('accepts one action per direction, each from its own ideas', () => {
    expect(
      refusal(
        schema(),
        synthesis([
          action(),
          action({ title: 'Post the new pricing on X', from_ideas: ['gauge-1'] }),
        ]),
      ),
    ).toBe('')
  })

  it('accepts a hand-off kickoff with an instruction', () => {
    expect(
      refusal(
        schema(),
        synthesis([
          action({
            kickoff: { kind: 'handoff', instruction: 'Write three X posts on the new pricing.' },
          }),
        ]),
      ),
    ).toBe('')
  })
})

describe('ranking the actions', () => {
  it('gives ICE as the mean of the three scores to one decimal', () => {
    expect(iceOf({ impact: 7, confidence: 6, ease: 8 })).toBe(7)
    expect(iceOf({ impact: 9, confidence: 4, ease: 4 })).toBe(5.7)
  })

  it('orders by ICE, then by impact, then as the synthesis listed them', () => {
    const ranked = rankActions([
      { title: 'a', impact: 5, confidence: 5, ease: 5 },
      { title: 'b', impact: 8, confidence: 5, ease: 2 },
      { title: 'c', impact: 9, confidence: 9, ease: 9 },
      { title: 'd', impact: 5, confidence: 5, ease: 5 },
    ])
    expect(ranked.map((a) => [a.title, a.rank, a.ice])).toEqual([
      ['c', 1, 9],
      ['b', 2, 5],
      ['a', 3, 5],
      ['d', 4, 5],
    ])
  })
})

describe('every round schema', () => {
  it('converts to an object schema the result capture takes', () => {
    const v = validator()
    expect(() => createResultCapture(readingSchema(v))).not.toThrow()
    expect(() => createResultCapture(ideasSchema(v))).not.toThrow()
    expect(() =>
      createResultCapture(critiqueSchema(v, { critic: 'gauge', ideas: IDEAS })),
    ).not.toThrow()
    expect(() =>
      createResultCapture(synthesisSchema(v, { team: TEAM, ideas: IDEAS })),
    ).not.toThrow()
  })
})
