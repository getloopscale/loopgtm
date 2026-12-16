import { describe, expect, it, vi } from 'vitest'

import type { ConceptScores, FilmConcept } from '../../shared/film-plan'

import { bestConcept, storyPlanner } from './plan'
import type { StoryPiece } from './review'
import { CONCEPT } from './story-fixture'

const concepts: FilmConcept[] = [
  { ...CONCEPT, framework: 'problem-agitate-solve', hooks: ['A1', 'A2', 'A3'] },
  { ...CONCEPT, framework: 'series-episode', hooks: ['B1', 'B2', 'B3'] },
  { ...CONCEPT, framework: 'before-after-bridge', hooks: ['C1', 'C2', 'C3'] },
]

const scored = (totals: [number, number, number], bestHook = 1): ConceptScores => ({
  scores: totals.map((t, i) => ({
    concept: i + 1,
    hook: t - 4,
    distinct: 1,
    trend: 1,
    proof: 1,
    offer: 1,
    bestHook,
    note: `note ${i + 1}`,
  })),
})

const input = {
  project: { id: 'p', name: 'Acme', language: 'en' },
  topic: 'Deploys',
  sources: '### Trend brief\n- Agents with a life of their own',
  ctaUrl: 'https://acme.dev/#waitlist',
}

describe('picking the concept of a promo film', () => {
  it('takes the concept with the highest total and the hook the judge picked', () => {
    const plan = bestConcept(concepts, scored([7, 9, 8], 2))

    expect([plan.concept.framework, plan.hook, plan.score]).toEqual(['series-episode', 'B2', 9])
  })

  it('takes the first concept on a tie', () => {
    expect(bestConcept(concepts, scored([8, 8, 6])).concept.framework).toBe('problem-agitate-solve')
  })
})

describe('planning a promo film', () => {
  it('writes the concepts toward the call to action, on the trend brief', async () => {
    const write = vi.fn(async (_p: { system: string; message: string }) => ({ concepts }))

    await storyPlanner({ write, judge: async () => scored([24, 8, 7]), review: async () => [] })(
      input,
    )

    expect(write.mock.calls[0]![0].system).toContain(
      'sends the viewer to https://acme.dev/#waitlist',
    )
    expect(write.mock.calls[0]![0].message).toContain('Agents with a life of their own')
  })

  it('gives the judge all three concepts with their hooks', async () => {
    const judge = vi.fn(async (_p: { system: string; message: string }) => scored([24, 8, 7]))

    await storyPlanner({ write: async () => ({ concepts }), judge, review: async () => [] })(input)

    expect(judge.mock.calls[0]![0].message).toMatch(/Hook 1: A1[\s\S]*Hook 1: B1[\s\S]*Hook 1: C1/)
  })

  it('plans again with what the honesty reviewer sent back', async () => {
    const write = vi.fn(async ({ message }: { message: string }) => ({
      concepts: message.includes('Too generic.')
        ? [concepts[1]!, concepts[0]!, concepts[2]!]
        : concepts,
    }))
    const review = async (p: StoryPiece) =>
      p.text.includes('problem-agitate-solve') ? ['Too generic.'] : []

    const plan = await storyPlanner({ write, judge: async () => scored([24, 8, 7]), review })(input)

    expect(plan.concept.framework).toBe('series-episode')
  })

  it('plans again with the judge note when the best concept would not stop a scroll', async () => {
    const write = vi.fn(async (_p: { system: string; message: string }) => ({ concepts }))
    const rounds = [scored([16, 9, 8]), scored([24, 9, 8])]
    const judge = async () => rounds.shift()!

    const plan = await storyPlanner({ write, judge, review: async () => [] })(input)

    expect(plan.score).toBe(24)
    expect(write.mock.calls[1]![0].message).toContain('The judge said: note 1')
  })

  it('settles for the best honest concept after three weak rounds', async () => {
    const rounds = [scored([12, 9, 8]), scored([18, 9, 8]), scored([15, 9, 8])]

    const plan = await storyPlanner({
      write: async () => ({ concepts }),
      judge: async () => rounds.shift()!,
      review: async () => [],
    })(input)

    expect(plan.score).toBe(18)
  })

  it('throws what was wrong when every round is refused, before the studio starts', async () => {
    const plan = storyPlanner({
      write: async () => ({ concepts }),
      judge: async () => scored([24, 8, 7]),
      review: async () => ['The proof is not in the sources.'],
    })

    await expect(plan(input)).rejects.toThrow('The proof is not in the sources.')
  })
})
