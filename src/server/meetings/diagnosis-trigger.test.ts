import { describe, expect, it } from 'vitest'

import type { OverviewNeed } from '../../shared/panel'
import { diagnose, type DiagnosisInput } from '../overview/diagnosis'
import { diagnosisKey, marketingCritical } from './diagnosis-trigger'

const DAYS = Array.from({ length: 28 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 14 + i)).toISOString().slice(0, 10),
)
const flat = (n: number) => Array<number>(28).fill(n)

/** 28 days where the 7 before the last 7 add up to `previous` and the last 7 to `recent`. */
function windows(previous: number, recent: number): number[] {
  const out = flat(0)
  out[14] = previous
  out[21] = recent
  return out
}

/** A project with steady visits, an unchanged Google position and AI answers that cite it. */
function healthy(): DiagnosisInput {
  return {
    days: DAYS,
    needs: [],
    visits: { state: 'ok', value: { daily: windows(100, 100) } },
    signups: { state: 'ok', value: { daily: flat(1) } },
    search: {
      state: 'ok',
      value: { impressions: flat(10), clicks: flat(1), position: flat(8) },
    },
    published: {
      days: [{ day: DAYS[21]!, channels: [{ channel: 'x', count: 2 }] }],
      weeks: [],
    },
    geo: {
      state: 'ok',
      value: {
        engines: ['chatgpt'],
        prompts: [{ id: 'p1', prompt: 'best agent host', cited: [true] }],
        askedAt: '2026-12-10T00:00:00Z',
      },
    },
    audit: { state: 'ok', value: { finishedAt: '2026-12-09T00:00:00Z', findings: [] } },
  }
}

const signalsOf = (input: DiagnosisInput) => marketingCritical(diagnose(input).areas)

const withVisits = (previous: number, recent: number): DiagnosisInput => ({
  ...healthy(),
  visits: { state: 'ok', value: { daily: windows(previous, recent) } },
})

const withRecentPosition = (recent: number): DiagnosisInput => ({
  ...healthy(),
  search: {
    state: 'ok',
    value: {
      impressions: flat(10),
      clicks: flat(1),
      position: flat(8).map((p, i) => (i >= 21 ? recent : p)),
    },
  },
})

const withCited = (cited: boolean): DiagnosisInput => ({
  ...healthy(),
  geo: {
    state: 'ok',
    value: {
      engines: ['chatgpt'],
      prompts: [
        { id: 'p1', prompt: 'best agent host', cited: [cited] },
        { id: 'p2', prompt: 'deploy an agent', cited: [false] },
      ],
      askedAt: '2026-12-10T00:00:00Z',
    },
  },
})

describe('the marketing critical rule of the meeting trigger', () => {
  it('holds nothing for a project whose marketing numbers are fine', () => {
    expect(signalsOf(healthy())).toEqual([])
  })

  it('fires when visits fell by exactly 30%', () => {
    expect(signalsOf(withVisits(100, 70))).toEqual(['visits_fell'])
  })

  it('does not fire when visits fell by 29%', () => {
    expect(signalsOf(withVisits(100, 71))).toEqual([])
  })

  it('fires when no AI answer cites the site', () => {
    expect(signalsOf(withCited(false))).toEqual(['ai_not_cited'])
  })

  it('does not fire when one AI answer cites the site', () => {
    expect(signalsOf(withCited(true))).toEqual([])
  })

  it('fires when the Google position got worse by exactly 3 places', () => {
    expect(signalsOf(withRecentPosition(11))).toEqual(['position_worse'])
  })

  it('does not fire when the Google position got worse by 2.9 places', () => {
    expect(signalsOf(withRecentPosition(10.9))).toEqual([])
  })

  it('ignores failed runs, failed cards and ChatGPT not connected, which make the Overview critical', () => {
    const needs: OverviewNeed[] = [
      { kind: 'failed_runs', count: 2 },
      { kind: 'failed_cards', count: 1 },
      { kind: 'chatgpt' },
    ]
    const input = { ...healthy(), needs }
    expect(diagnose(input).level).toBe('critical')
    expect(signalsOf(input)).toEqual([])
  })
})

describe('the key of a diagnosis meeting', () => {
  it('is the UTC day, so a second run that day finds it taken', () => {
    expect(diagnosisKey(new Date('2026-12-12T23:59:00-03:00'))).toBe('diagnosis:2026-12-13')
  })
})
