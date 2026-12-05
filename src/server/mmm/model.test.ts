import { describe, expect, it } from 'vitest'

import { hill, simulate } from '../../shared/mmm'

import { fitMmm, MIN_OUTCOME_TOTAL, MIN_WEEKS, readiness, type MmmWeek } from './model'

/** A seeded generator, so the synthetic history is the same on every run. */
function seeded(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  const normal = () => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next())
  return { next, normal }
}

const week = (i: number) => new Date(Date.UTC(2025, 0, 6 + 7 * i)).toISOString().slice(0, 10)

/**
 * Two years of weeks with a known answer. The blog adds sign ups (decay 0.6, half saturation 3, up
 * to 12 a week) and runs in bursts of six weeks with pauses between them, as a real calendar does;
 * X publishes as much but adds nothing; the base grows from 5 to 8 a week. With `paused: false` the
 * blog publishes every week.
 */
function knownHistory({ seed = 7, paused = true, weeks = 104 } = {}) {
  const { next, normal } = seeded(seed)
  let carried = 0
  let blogTotal = 0
  const history: MmmWeek[] = []
  for (let t = 0; t < weeks; t++) {
    const on = !paused || Math.floor(t / 6) % 2 === 0 || next() < 0.2
    const blog = on ? 1 + Math.floor(next() * 4) : 0
    const x = Math.floor(next() * 7)
    carried = blog + 0.6 * carried
    const blogEffect = 12 * hill(carried, 3)
    blogTotal += blogEffect
    const base = 5 + (3 * t) / (weeks - 1)
    history.push({ week: week(t), outcome: base + blogEffect + 0.5 * normal(), media: { blog, x } })
  }
  return { history, blogTotal }
}

describe('whether the history can carry a model', () => {
  it('refuses one week, and says how much is missing', () => {
    const r = readiness([{ week: '2026-11-30', outcome: 1, media: { blog: 4 } }])
    expect(r.ready).toBe(false)
    expect(r.weeks).toBe(1)
    expect(r.required).toBe(MIN_WEEKS)
    expect(r.outcomeTotal).toBe(1)
    expect(r.outcomeRequired).toBe(MIN_OUTCOME_TOTAL)
    expect(r.channels).toEqual([{ channel: 'blog', activeWeeks: 1, usable: false }])
    expect(r.activeWeeksRequired).toBe(4)
  })

  it('leaves out a channel that published in too few weeks or always the same amount', () => {
    const weeks = Array.from({ length: 30 }, (_, t) => ({
      week: week(t),
      outcome: 2,
      media: { blog: t % 2, reddit: t < 2 ? 1 : 0, x: 3 },
    }))
    const r = readiness(weeks)
    expect(r.channels).toEqual([
      { channel: 'blog', activeWeeks: 15, usable: true },
      { channel: 'reddit', activeWeeks: 2, usable: false },
      { channel: 'x', activeWeeks: 30, usable: false },
    ])
    expect(r.ready).toBe(true)
    expect(r.preliminary).toBe(true)
  })

  it('asks for more weeks as more channels are modelled', () => {
    const weeks = Array.from({ length: 30 }, (_, t) => ({
      week: week(t),
      outcome: 2,
      media: { a: t % 2, b: (t + 1) % 2, c: t % 3, d: t % 4 },
    }))
    const r = readiness(weeks)
    expect(r.required).toBe(8 * (4 + 2))
    expect(r.ready).toBe(false)
  })

  it('needs enough sign ups in total', () => {
    const weeks = Array.from({ length: 60 }, (_, t) => ({
      week: week(t),
      outcome: t === 0 ? 1 : 0,
      media: { blog: t % 2 },
    }))
    expect(readiness(weeks).ready).toBe(false)
  })
})

describe('the fitted model', () => {
  const { history, blogTotal } = knownHistory()
  const result = fitMmm(history, { draws: 20 })
  const blog = result.channels.find((c) => c.channel === 'blog')!
  const x = result.channels.find((c) => c.channel === 'x')!

  it('refuses to fit a history that cannot carry it', () => {
    expect(() => fitMmm([{ week: '2026-11-30', outcome: 1, media: { blog: 4 } }])).toThrow(
      /Not enough history for the marketing mix model: 1 of 26 weeks, 1 of 30 sign ups/,
    )
  })

  it('finds the channel that adds sign ups, and not the one that only publishes', () => {
    // Two years of weekly noise leave about this much doubt on the size of a channel.
    expect(Math.abs(blog.contribution - blogTotal) / blogTotal).toBeLessThan(0.2)
    expect(x.contribution).toBeLessThan(0.1 * blog.contribution)
    expect(result.r2).toBeGreaterThan(0.8)
    expect(blog.neverPaused).toBe(false)
  })

  it.each([11, 23, 42])(
    'shows a range that holds the true contribution (history %i)',
    (seed) => {
      const known = knownHistory({ seed })
      const fit = fitMmm(known.history, { draws: 50 })
      const found = fit.channels.find((c) => c.channel === 'blog')!
      expect(found.contributionLow).toBeLessThanOrEqual(known.blogTotal)
      expect(found.contributionHigh).toBeGreaterThanOrEqual(known.blogTotal)
      // Each draw searches the curves again: a few seconds per history.
    },
    30_000,
  )

  it('splits every week into the base and the channels, adding up to the fit', () => {
    const channels = result.channels.reduce((sum, c) => sum + c.contribution, 0)
    const fitted = result.weeks.reduce((sum, w) => sum + w.fitted, 0)
    expect(result.baseTotal + channels).toBeCloseTo(fitted, 6)
    expect(result.outcomeTotal).toBeCloseTo(
      history.reduce((sum, w) => sum + w.outcome, 0),
      6,
    )
  })

  it('never gives a channel a negative effect', () => {
    for (const channel of result.channels) {
      expect(channel.coefficient).toBeGreaterThanOrEqual(0)
      expect(channel.draws.every((d) => d.coefficient >= 0)).toBe(true)
      expect(channel.marginal).toBeGreaterThanOrEqual(0)
    }
  })

  it('gives the same answer for the same history', () => {
    expect(fitMmm(history, { draws: 5 })).toEqual(fitMmm(history, { draws: 5 }))
  })

  it('warns when a channel never paused, since part of its effect then looks like the base', () => {
    const always = fitMmm(knownHistory({ paused: false }).history, { draws: 5 })
    expect(always.channels.find((c) => c.channel === 'blog')!.neverPaused).toBe(true)
  })

  it('adds less for each extra item of a weekly plan, and nothing for a channel left out', () => {
    const plan = (n: number) => simulate(result, { blog: n }).expected
    expect(plan(0)).toBeCloseTo(result.base, 6)
    expect(plan(2) - plan(1)).toBeGreaterThan(plan(3) - plan(2))
    const scenario = simulate(result, { blog: 2 })
    expect(scenario.low).toBeLessThanOrEqual(scenario.expected)
    expect(scenario.high).toBeGreaterThanOrEqual(scenario.expected)
    expect(scenario.byChannel.x).toBe(0)
  })
})
