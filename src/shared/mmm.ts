/**
 * The response curves of the marketing mix model, shared by the server that fits them and the page
 * that simulates a weekly plan with them. Each channel's effect goes through two steps:
 *
 * - adstock: what went out keeps acting in the weeks after, `a[t] = x[t] + decay * a[t - 1]`;
 * - saturation: a Hill curve, `a / (a + halfSaturation)`, so each extra item adds less than the last.
 *
 * The channel then adds `coefficient * saturation` sign ups to the week.
 */

/** The shape and size of one channel's effect. */
export type MmmCurveShape = {
  /** Share of a week's effect carried into the next week, from 0 to below 1. */
  decay: number
  /** The adstocked level at which the channel gives half its maximum effect. */
  halfSaturation: number
  coefficient: number
}

/**
 * One channel of a fitted model, with the curve of every bootstrap draw; draw `i` of every channel
 * comes from the same refit.
 */
export type MmmCurve = MmmCurveShape & { channel: string; draws: MmmCurveShape[] }

/** What a model needs to simulate a plan: the weekly base and the channels. */
export type MmmScenarioInput = {
  /** Sign ups per week without any channel, at the level of the last week fitted. */
  base: number
  baseDraws: number[]
  channels: MmmCurve[]
}

export type MmmScenario = {
  expected: number
  /** The 5th and 95th percentiles over the bootstrap draws. */
  low: number
  high: number
  byChannel: Record<string, number>
}

export function hill(level: number, halfSaturation: number): number {
  return level <= 0 ? 0 : level / (level + halfSaturation)
}

/** The adstocked level a channel settles at when `perWeek` items go out every week. */
export function steadyLevel(perWeek: number, decay: number): number {
  return perWeek / (1 - decay)
}

/** Sign ups per week a channel adds once `perWeek` items a week have gone out long enough. */
export function weeklyLift(curve: MmmCurveShape, perWeek: number): number {
  return curve.coefficient * hill(steadyLevel(perWeek, curve.decay), curve.halfSaturation)
}

/** The value below which `p` of the sorted `values` fall, interpolating between neighbours. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) throw new Error('percentile of no values')
  const sorted = [...values].sort((a, b) => a - b)
  const at = p * (sorted.length - 1)
  const below = Math.floor(at)
  const above = Math.min(below + 1, sorted.length - 1)
  return sorted[below]! + (sorted[above]! - sorted[below]!) * (at - below)
}

/**
 * Sign ups per week a plan of `perWeek` items per channel would bring once it settled, with the
 * range of the bootstrap draws. A channel the plan leaves out publishes nothing.
 */
export function simulate(model: MmmScenarioInput, perWeek: Record<string, number>): MmmScenario {
  const planned = (channel: string) => perWeek[channel] ?? 0
  const byChannel: Record<string, number> = {}
  for (const curve of model.channels)
    byChannel[curve.channel] = weeklyLift(curve, planned(curve.channel))
  const expected = model.base + Object.values(byChannel).reduce((sum, n) => sum + n, 0)
  const totals = model.baseDraws.map((base, i) =>
    model.channels.reduce((sum, curve) => {
      const draw = curve.draws[i]
      return draw ? sum + weeklyLift(draw, planned(curve.channel)) : sum
    }, base),
  )
  return {
    expected,
    low: totals.length ? percentile(totals, 0.05) : expected,
    high: totals.length ? percentile(totals, 0.95) : expected,
    byChannel,
  }
}
