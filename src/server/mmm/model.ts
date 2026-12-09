/**
 * A marketing mix model small enough to read: weekly sign ups explained by a base (a level and a
 * trend) plus what each channel published, with adstock and saturation (see `src/shared/mmm.ts`).
 *
 * - The decay and half saturation of each channel come from a grid, chosen by the error on held out
 *   blocks of consecutive weeks, one channel at a time.
 * - The coefficients come from a ridge regression whose channel coefficients cannot go below zero:
 *   publishing is not allowed to remove sign ups.
 * - The ranges come from a moving block bootstrap of the residuals, refitted with the same curves,
 *   seeded so the same history always gives the same answer.
 *
 * `readiness` decides whether the history can carry a fit at all. Below it the model answers
 * nothing, because a fit on a few weeks would print contributions the data does not hold.
 */

import { hill, percentile, weeklyLift, type MmmCurve, type MmmCurveShape } from '../../shared/mmm'
import type { MmmChannelView, MmmReadinessView, MmmResultView } from '../../shared/panel'

/** One complete week: the sign ups and the items each channel published. */
export type MmmWeek = { week: string; outcome: number; media: Record<string, number> }

/**
 * The guidance this follows asks for one to two years of weekly data. Half a year is the floor
 * below which nothing is shown, and under a full year the result is marked preliminary.
 */
export const MIN_WEEKS = 26
export const FULL_WEEKS = 52
/** Weeks of data per estimated coefficient (one per channel, plus the level and the trend). */
export const WEEKS_PER_COEFFICIENT = 8
/** A channel published in fewer weeks than this has no variation to learn from, and is left out. */
export const MIN_ACTIVE_WEEKS = 4
/** Below this many sign ups in total, week to week noise is larger than any channel's effect. */
export const MIN_OUTCOME_TOTAL = 30

const DECAYS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
/** Half saturation as a multiple of the channel's mean adstocked level in its active weeks. */
const HALF_SATURATION_SCALES = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]
const PENALTIES = [0.01, 0.1, 1, 10]
const FOLDS = 4
const BLOCK_WEEKS = 4
/** How many recent weeks set the pace the marginal return is measured at. */
const RECENT_WEEKS = 13

export function readiness(weeks: MmmWeek[]): MmmReadinessView {
  const names = [...new Set(weeks.flatMap((w) => Object.keys(w.media)))].sort()
  const channels = names.map((channel) => {
    const series = weeks.map((w) => w.media[channel] ?? 0)
    const activeWeeks = series.filter((n) => n > 0).length
    const varies = new Set(series).size > 1
    return { channel, activeWeeks, usable: activeWeeks >= MIN_ACTIVE_WEEKS && varies }
  })
  const usable = channels.filter((c) => c.usable).length
  const required = Math.max(MIN_WEEKS, WEEKS_PER_COEFFICIENT * (usable + 2))
  const outcomeTotal = weeks.reduce((sum, w) => sum + w.outcome, 0)
  const ready = weeks.length >= required && outcomeTotal >= MIN_OUTCOME_TOTAL && usable > 0
  return {
    weeks: weeks.length,
    required,
    outcomeTotal,
    outcomeRequired: MIN_OUTCOME_TOTAL,
    channels,
    activeWeeksRequired: MIN_ACTIVE_WEEKS,
    ready,
    preliminary: ready && weeks.length < FULL_WEEKS,
  }
}

/** A seeded generator of numbers in [0, 1) (mulberry32), so a refit draws the same blocks. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function adstock(series: number[], decay: number): number[] {
  const out: number[] = []
  let carried = 0
  for (const n of series) {
    carried = n + decay * carried
    out.push(carried)
  }
  return out
}

type Transform = { decay: number; scale: number }

/** The saturated, adstocked series of a channel, and the half saturation it used. */
function transform(series: number[], { decay, scale }: Transform) {
  const level = adstock(series, decay)
  const active = level.filter((n) => n > 0)
  const mean = active.length ? active.reduce((a, b) => a + b, 0) / active.length : 1
  const halfSaturation = scale * mean
  return { halfSaturation, column: level.map((n) => hill(n, halfSaturation)) }
}

/** Solves `a x = b` for a small square system by Gaussian elimination with partial pivoting. */
function linearSolve(a: number[][], b: number[]): number[] {
  const m = b.length
  const rows = a.map((row, i) => [...row, b[i]!])
  for (let col = 0; col < m; col++) {
    let pivot = col
    for (let r = col + 1; r < m; r++) {
      if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r
    }
    ;[rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!]
    const lead = rows[col]![col]!
    if (Math.abs(lead) < 1e-12) continue
    for (let r = 0; r < m; r++) {
      if (r === col) continue
      const factor = rows[r]![col]! / lead
      if (factor === 0) continue
      for (let c = col; c <= m; c++) rows[r]![c]! -= factor * rows[col]![c]!
    }
  }
  return rows.map((row, i) => (Math.abs(row[i]!) < 1e-12 ? 0 : row[m]! / row[i]!))
}

/**
 * Ridge regression with an active set (Lawson and Hanson): column 0 is the level and is not
 * penalised, and columns marked in `nonNegative` stay at zero or above. A column held at zero comes
 * back while the gradient says the fit would improve with it.
 */
function solve(columns: number[][], y: number[], penalty: number, nonNegative: boolean[]) {
  return solveProducts(products(columns, y), penalty, nonNegative)
}

type Products = { gram: number[][]; xty: number[] }

/** The cross products of the columns and of the columns with `y`, leaving out weeks `skip`. */
function products(columns: number[][], y: number[], skip = { from: 0, to: 0 }): Products {
  const p = columns.length
  const gram = Array.from({ length: p }, () => new Array<number>(p).fill(0))
  const xty = new Array<number>(p).fill(0)
  for (let t = 0; t < y.length; t++) {
    if (t >= skip.from && t < skip.to) continue
    for (let i = 0; i < p; i++) {
      const vi = columns[i]![t]!
      if (vi === 0) continue
      xty[i]! += vi * y[t]!
      for (let j = i; j < p; j++) gram[i]![j]! += vi * columns[j]![t]!
    }
  }
  for (let i = 0; i < p; i++) for (let j = 0; j < i; j++) gram[i]![j] = gram[j]![i]!
  return { gram, xty }
}

function solveProducts({ gram, xty }: Products, penalty: number, nonNegative: boolean[]) {
  const p = xty.length
  const ridge = (j: number) => (j === 0 ? 0 : penalty)
  const empty = (j: number) => gram[j]![j]! === 0
  const free = new Set(xty.map((_, j) => j).filter((j) => !empty(j)))
  const beta = new Array<number>(p).fill(0)
  for (let round = 0; round < 3 * p + 3; round++) {
    // Fit the free columns; drop the most negative constrained one until none is negative.
    for (;;) {
      const idx = [...free]
      const solved = linearSolve(
        idx.map((i) => idx.map((j) => gram[i]![j]! + (i === j ? ridge(i) : 0))),
        idx.map((i) => xty[i]!),
      )
      beta.fill(0)
      idx.forEach((j, k) => (beta[j] = solved[k]!))
      const negative = idx
        .filter((j) => nonNegative[j] && beta[j]! < 0)
        .sort((a, b) => beta[a]! - beta[b]!)
      if (negative.length === 0) break
      free.delete(negative[0]!)
    }
    // A held column whose gradient is positive would raise the fit: let the best one back in.
    let entering = -1
    let steepest = 1e-9
    for (let j = 0; j < p; j++) {
      if (free.has(j) || empty(j)) continue
      let gradient = xty[j]!
      for (let k = 0; k < p; k++) gradient -= gram[j]![k]! * beta[k]!
      if (gradient > steepest) {
        steepest = gradient
        entering = j
      }
    }
    if (entering < 0) break
    free.add(entering)
  }
  return beta
}

const predict = (columns: number[][], beta: number[], t: number) =>
  columns.reduce((sum, col, j) => sum + col[t]! * beta[j]!, 0)

type Design = { columns: number[][]; nonNegative: boolean[]; halfSaturations: number[] }

function design(weeks: MmmWeek[], channels: string[], transforms: Transform[]): Design {
  const n = weeks.length
  const level = weeks.map(() => 1)
  const trend = weeks.map((_, t) => (n > 1 ? t / (n - 1) : 0))
  const media = channels.map((channel, i) =>
    transform(
      weeks.map((w) => w.media[channel] ?? 0),
      transforms[i]!,
    ),
  )
  return {
    columns: [level, trend, ...media.map((m) => m.column)],
    nonNegative: [false, false, ...channels.map(() => true)],
    halfSaturations: media.map((m) => m.halfSaturation),
  }
}

/** Mean absolute error per week when each block of consecutive weeks is predicted by the others. */
function holdoutError(d: Design, y: number[], penalty: number): number {
  const n = y.length
  let error = 0
  for (let fold = 0; fold < FOLDS; fold++) {
    const from = Math.floor((fold * n) / FOLDS)
    const to = Math.floor(((fold + 1) * n) / FOLDS)
    const beta = solveProducts(products(d.columns, y, { from, to }), penalty, d.nonNegative)
    for (let t = from; t < to; t++) error += Math.abs(y[t]! - predict(d.columns, beta, t))
  }
  return error / n
}

/** Residuals resampled in blocks of consecutive weeks, so week to week correlation survives. */
function blockResample(residuals: number[], next: () => number): number[] {
  const n = residuals.length
  const out: number[] = []
  while (out.length < n) {
    const start = Math.floor(next() * Math.max(1, n - BLOCK_WEEKS + 1))
    for (let k = 0; k < BLOCK_WEEKS && out.length < n; k++) out.push(residuals[start + k]!)
  }
  return out
}

type Search = { transforms: Transform[]; penalty: number; heldOut: number }

/**
 * Picks every channel's curve against the others, then the penalty for those curves, `passes` times,
 * starting from `start`.
 */
function searchCurves(
  weeks: MmmWeek[],
  channels: string[],
  y: number[],
  start: Search,
  passes: number,
): Search {
  const transforms = start.transforms.map((t) => ({ ...t }))
  let penalty = start.penalty
  let heldOut = Infinity
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < channels.length; i++) {
      let best = { error: Infinity, transform: transforms[i]! }
      for (const decay of DECAYS) {
        for (const scale of HALF_SATURATION_SCALES) {
          transforms[i] = { decay, scale }
          const error = holdoutError(design(weeks, channels, transforms), y, penalty)
          if (error < best.error) best = { error, transform: { decay, scale } }
        }
      }
      transforms[i] = best.transform
    }
    const candidate = design(weeks, channels, transforms)
    heldOut = Infinity
    for (const p of PENALTIES) {
      const error = holdoutError(candidate, y, p)
      if (error < heldOut) {
        heldOut = error
        penalty = p
      }
    }
  }
  return { transforms, penalty, heldOut }
}

/** A fit with given curves: the coefficients, and the design they multiply. */
function fitWith(weeks: MmmWeek[], channels: string[], y: number[], search: Search) {
  const d = design(weeks, channels, search.transforms)
  const beta = solve(d.columns, y, search.penalty, d.nonNegative)
  const sumOf = (j: number) => d.columns[j]!.reduce((a, b) => a + b, 0)
  return {
    d,
    beta,
    transforms: search.transforms,
    base: (t: number) => beta[0]! + beta[1]! * d.columns[1]![t]!,
    contribution: (i: number) => beta[i + 2]! * sumOf(i + 2),
  }
}

/** A saturated level that never falls below this share of its peak counts as never paused. */
const NEVER_PAUSED_FLOOR = 0.25

/**
 * Fits the model on a history `readiness` accepted. Throws when it did not: callers check first,
 * and fitting anyway would be the mistake this module exists to prevent.
 *
 * Each bootstrap draw searches the curves again on its resampled weeks, so the ranges include the
 * doubt about the shape of each curve, which is larger than the doubt about the coefficients.
 */
export function fitMmm(
  weeks: MmmWeek[],
  opts: { draws?: number; seed?: number } = {},
): MmmResultView {
  const ready = readiness(weeks)
  if (!ready.ready) {
    throw new Error(
      `Not enough history for the marketing mix model: ${ready.weeks} of ${ready.required} weeks, ` +
        `${ready.outcomeTotal} of ${ready.outcomeRequired} sign ups`,
    )
  }
  const channels = ready.channels.filter((c) => c.usable).map((c) => c.channel)
  const y = weeks.map((w) => w.outcome)
  const n = y.length
  const total = y.reduce((a, b) => a + b, 0)

  const start: Search = {
    transforms: channels.map(() => ({ decay: 0.4, scale: 1 })),
    penalty: 1,
    heldOut: Infinity,
  }
  const search = searchCurves(weeks, channels, y, start, 3)
  const main = fitWith(weeks, channels, y, search)
  const fitted = y.map((_, t) => predict(main.d.columns, main.beta, t))
  const mean = total / n
  const sse = y.reduce((sum, v, t) => sum + (v - fitted[t]!) ** 2, 0)
  const sst = y.reduce((sum, v) => sum + (v - mean) ** 2, 0)

  const next = random(opts.seed ?? 1)
  const residuals = y.map((v, t) => v - fitted[t]!)
  const draws = Array.from({ length: opts.draws ?? 100 }, () => {
    const resampled = blockResample(residuals, next)
    const yDraw = fitted.map((f, t) => f + resampled[t]!)
    const again = searchCurves(weeks, channels, yDraw, search, 1)
    return fitWith(weeks, channels, yDraw, again)
  })

  const channelViews: MmmChannelView[] = channels.map((channel, i) => {
    const recent = weeks.slice(-RECENT_WEEKS).map((w) => w.media[channel] ?? 0)
    const recentPerWeek = recent.reduce((a, b) => a + b, 0) / recent.length
    const curveOf = (fit: ReturnType<typeof fitWith>): MmmCurveShape => ({
      decay: fit.transforms[i]!.decay,
      halfSaturation: fit.d.halfSaturations[i]!,
      coefficient: fit.beta[i + 2]!,
    })
    const curve: MmmCurve = { channel, ...curveOf(main), draws: draws.map(curveOf) }
    const contributions = draws.map((fit) => fit.contribution(i))
    const column = main.d.columns[i + 2]!
    const peak = Math.max(...column)
    return {
      ...curve,
      contribution: main.contribution(i),
      contributionLow: contributions.length ? percentile(contributions, 0.05) : 0,
      contributionHigh: contributions.length ? percentile(contributions, 0.95) : 0,
      share: total > 0 ? main.contribution(i) / total : 0,
      marginal: weeklyLift(curve, recentPerWeek + 1) - weeklyLift(curve, recentPerWeek),
      recentPerWeek,
      neverPaused: peak > 0 && Math.min(...column) / peak > NEVER_PAUSED_FLOOR,
    }
  })

  return {
    r2: sst > 0 ? 1 - sse / sst : 0,
    holdoutError: search.heldOut,
    baseTotal: y.reduce((sum, _, t) => sum + main.base(t), 0),
    outcomeTotal: total,
    base: main.base(n - 1),
    baseDraws: draws.map((fit) => fit.base(n - 1)),
    channels: channelViews,
    weeks: weeks.map((w, t) => ({
      week: w.week,
      outcome: w.outcome,
      fitted: fitted[t]!,
      base: main.base(t),
    })),
  }
}
