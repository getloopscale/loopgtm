import { describe, expect, it } from 'vitest'

import { judge, TRACK_GRACE_DAYS } from './tracking'

const DAY = 86_400_000
const deadlineAt = new Date('2026-12-20T07:00:00Z')
const after = (days: number) => new Date(deadlineAt.getTime() + days * DAY)

describe('judging an action at its deadline', () => {
  const visits = { target: 60, lowerIsBetter: false, deadlineAt, unavailable: null }

  it('judges nothing before the deadline', () => {
    expect(judge({ ...visits, value: 80, now: after(-1) })).toBeNull()
  })

  it('is a hit when visits reached the target', () => {
    expect(judge({ ...visits, value: 60, now: after(0) })).toEqual({ outcome: 'hit', reason: null })
  })

  it('is a miss when visits stayed below the target', () => {
    expect(judge({ ...visits, value: 59, now: after(0) })).toEqual({
      outcome: 'miss',
      reason: null,
    })
  })

  it('is a hit when a Google position is at or below its target', () => {
    const position = { target: 8, lowerIsBetter: true, deadlineAt, unavailable: null }
    expect(judge({ ...position, value: 8, now: after(0) })?.outcome).toBe('hit')
    expect(judge({ ...position, value: 6.5, now: after(0) })?.outcome).toBe('hit')
    expect(judge({ ...position, value: 9, now: after(0) })?.outcome).toBe('miss')
  })

  it('waits for a source that cannot be read during the grace days', () => {
    const blind = { ...visits, value: null, unavailable: 'Search Console is not connected.' }
    expect(judge({ ...blind, now: after(TRACK_GRACE_DAYS - 1) })).toBeNull()
  })

  it('is unknown with the reason once the grace days are over', () => {
    const blind = { ...visits, value: null, unavailable: 'Search Console is not connected.' }
    const verdict = judge({ ...blind, now: after(TRACK_GRACE_DAYS) })
    expect(verdict?.outcome).toBe('unknown')
    expect(verdict?.reason).toContain('Search Console is not connected.')
  })
})
