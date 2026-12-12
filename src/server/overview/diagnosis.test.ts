import { describe, expect, it } from 'vitest'

import type { OverviewNeed } from '../../shared/panel'
import {
  ACTION_RANK,
  diagnose,
  LOW_CTR,
  MAX_ACTIONS,
  MIN_IMPRESSIONS_FOR_CTR,
  MIN_TO_COMPARE,
  POSITION_WORSE_BY,
  VISITS_FALL,
  VISITS_RISE,
  type DiagnosisInput,
} from './diagnosis'

const DAYS = Array.from({ length: 28 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 14 + i)).toISOString().slice(0, 10),
)
const RECENT_FIRST = DAYS[21]!
const PREVIOUS_FIRST = DAYS[14]!

/** 28 days where the 7 before the last 7 add up to `previous` and the last 7 to `recent`. */
function windows(previous: number, recent: number, older = 0): number[] {
  const out = Array<number>(28).fill(0)
  out[0] = older
  out[14] = previous
  out[21] = recent
  return out
}

const flat = (n: number) => Array<number>(28).fill(n)

/** A project where every area is fine: steady visits, sign ups, Google, AI citations, no findings. */
function healthy(): DiagnosisInput {
  return {
    days: DAYS,
    needs: [],
    visits: { state: 'ok', value: { daily: flat(20) } },
    signups: { state: 'ok', value: { daily: flat(1) } },
    search: {
      state: 'ok',
      value: { impressions: flat(10), clicks: flat(1), position: flat(8) },
    },
    published: {
      days: [
        { day: PREVIOUS_FIRST, channels: [{ channel: 'blog', count: 1 }] },
        { day: RECENT_FIRST, channels: [{ channel: 'x', count: 2 }] },
      ],
      weeks: [],
    },
    geo: {
      state: 'ok',
      value: {
        engines: ['chatgpt', 'gemini'],
        prompts: [
          { id: 'p1', prompt: 'best agent host', cited: [true, false] },
          { id: 'p2', prompt: 'deploy an agent', cited: [false, null] },
        ],
        askedAt: '2026-12-10T00:00:00Z',
      },
    },
    audit: { state: 'ok', value: { finishedAt: '2026-12-09T00:00:00Z', findings: [] } },
  }
}

const withVisits = (daily: number[]): DiagnosisInput => ({
  ...healthy(),
  visits: { state: 'ok', value: { daily } },
})

const codes = (input: DiagnosisInput) => diagnose(input).headline.map((f) => f.code)
const kinds = (input: DiagnosisInput) => diagnose(input).actions.map((a) => a.kind)

describe('a healthy project', () => {
  it('is good, says so, and asks for nothing', () => {
    const d = diagnose(healthy())
    expect(d.level).toBe('good')
    expect(d.headline).toEqual([{ code: 'all_clear' }])
    expect(d.actions).toEqual([])
    expect(Object.values(d.areas).map((a) => a.status)).toEqual([
      'good',
      'good',
      'good',
      'good',
      'good',
    ])
  })
})

describe('visits', () => {
  it(`fall when the last 7 days have ${VISITS_FALL * 100}% fewer than the 7 before`, () => {
    const d = diagnose(withVisits(windows(100, 70)))
    expect(d.areas.visits).toEqual({
      status: 'bad',
      code: 'falling',
      recent: 70,
      previous: 100,
      change: -0.3,
    })
    expect(d.headline[0]).toEqual({ code: 'visits_fell', percent: 30, recent: 70, previous: 100 })
    expect(d.level).toBe('attention')
  })

  it('hold just above the fall threshold', () => {
    const d = diagnose(withVisits(windows(100, 71)))
    expect(d.areas.visits).toMatchObject({ status: 'good', code: 'steady' })
    expect(codes(withVisits(windows(100, 71)))).not.toContain('visits_fell')
  })

  it(`rise when the last 7 days have ${VISITS_RISE * 100}% more`, () => {
    const d = diagnose(withVisits(windows(100, 130)))
    expect(d.areas.visits).toMatchObject({ status: 'good', code: 'rising', change: 0.3 })
    expect(d.headline).toContainEqual({
      code: 'visits_rose',
      percent: 30,
      recent: 130,
      previous: 100,
    })
  })

  it('hold just under the rise threshold', () => {
    expect(diagnose(withVisits(windows(100, 129))).areas.visits.code).toBe('steady')
  })

  it('compare only the rolling windows, not older days', () => {
    expect(diagnose(withVisits(windows(100, 100, 5000))).areas.visits.code).toBe('steady')
  })

  it(`are not compared under ${MIN_TO_COMPARE} visits in the previous 7 days`, () => {
    const low = diagnose(withVisits(windows(MIN_TO_COMPARE - 1, 2)))
    expect(low.areas.visits).toMatchObject({ status: 'warn', code: 'low', change: null })
    expect(low.headline.map((f) => f.code)).not.toContain('visits_fell')
    const from = diagnose(withVisits(windows(MIN_TO_COMPARE, 2)))
    expect(from.areas.visits.code).toBe('falling')
  })

  it('that grow from almost nothing count as rising with no percentage', () => {
    const d = diagnose(withVisits(windows(3, 60)))
    expect(d.areas.visits).toMatchObject({ status: 'good', code: 'rising', change: null })
    expect(d.headline.map((f) => f.code)).not.toContain('visits_rose')
  })
})

describe('publishing', () => {
  it('with nothing out in the last 7 days asks to run the week, naming the 7 before', () => {
    const input: DiagnosisInput = {
      ...healthy(),
      published: {
        days: [
          { day: PREVIOUS_FIRST, channels: [{ channel: 'blog', count: 4 }] },
          { day: DAYS[20]!, channels: [{ channel: 'x', count: 2 }] },
          { day: DAYS[0]!, channels: [{ channel: 'x', count: 9 }] },
        ],
        weeks: [],
      },
    }
    const d = diagnose(input)
    expect(d.headline).toContainEqual({ code: 'no_publications', previous: 6 })
    expect(d.actions[0]).toEqual({ kind: 'publish', to: '/calendar', previous: 6 })
  })

  it('with one item out in the last 7 days asks nothing', () => {
    expect(kinds(healthy())).not.toContain('publish')
  })
})

describe('sign ups', () => {
  it('at zero in the last 7 days are stalled, with the visits they came from', () => {
    const input: DiagnosisInput = {
      ...healthy(),
      signups: { state: 'ok', value: { daily: windows(3, 0, 1) } },
    }
    const d = diagnose(input)
    expect(d.areas.signups).toEqual({ status: 'bad', code: 'stalled', recent: 0, total: 4 })
    expect(d.headline).toContainEqual({ code: 'no_signups', visits: 140 })
    expect(d.actions).toContainEqual({ kind: 'check_signups', to: '/analytics', visits: 140 })
  })

  it('at one are coming', () => {
    const input: DiagnosisInput = {
      ...healthy(),
      signups: { state: 'ok', value: { daily: windows(0, 1) } },
    }
    expect(diagnose(input).areas.signups).toMatchObject({ status: 'good', code: 'coming' })
  })
})

describe('Google', () => {
  const search = (
    impressions: (number | null)[],
    clicks: (number | null)[],
    position: (number | null)[] = flat(8),
  ): DiagnosisInput => ({
    ...healthy(),
    search: { state: 'ok', value: { impressions, clicks, position } },
  })

  it(`with impressions but under ${LOW_CTR * 100}% clicks over 28 days is seen and not chosen`, () => {
    const impressions = flat(0).map((_, i) => (i < 25 ? 2 : 0)) // 50 impressions
    const clicks = flat(0)
    const d = diagnose(search(impressions, clicks))
    expect(d.areas.google).toMatchObject({ status: 'warn', code: 'low_ctr', clicks: 0, ctr: 0 })
    expect(d.headline).toContainEqual({ code: 'low_ctr', impressions: 50, clicks: 0 })
    expect(d.actions).toContainEqual({
      kind: 'improve_search',
      to: '/seo',
      impressions: 50,
      clicks: 0,
    })
  })

  it('at exactly the CTR threshold is fine', () => {
    const impressions = flat(0).map((_, i) => (i < 25 ? 2 : 0))
    const clicks = flat(0)
    clicks[3] = LOW_CTR * 50
    expect(diagnose(search(impressions, clicks)).areas.google.code).toBe('showing')
  })

  it(`does not judge the CTR under ${MIN_IMPRESSIONS_FOR_CTR} impressions`, () => {
    const impressions = flat(0).map((_, i) => (i < 7 ? 7 : 0)) // 49
    expect(diagnose(search(impressions, flat(0))).areas.google.code).toBe('showing')
  })

  it(`worsens when the average position drops by ${POSITION_WORSE_BY} places or more`, () => {
    const position = flat(8).map((p, i) => (i >= 21 ? 11 : p))
    const d = diagnose(search(flat(10), flat(1), position))
    expect(d.areas.google).toMatchObject({
      status: 'warn',
      code: 'position_worse',
      position: 11,
      previousPosition: 8,
    })
    expect(d.headline).toContainEqual({ code: 'position_worse', previous: 8, recent: 11 })
  })

  it('holds when the position drops by less', () => {
    const position = flat(8).map((p, i) => (i >= 21 ? 10.9 : p))
    expect(diagnose(search(flat(10), flat(1), position)).areas.google.code).toBe('showing')
  })

  it('weights the position by impressions', () => {
    const impressions = flat(10)
    const position = flat(8)
    impressions[21] = 1
    position[21] = 90 // one impression far down barely moves the week
    expect(diagnose(search(impressions, flat(1), position)).areas.google.code).toBe('showing')
  })

  it('compares the 7 days Search Console has reported, not the days it has not yet', () => {
    const impressions: (number | null)[] = windows(70, 70)
    impressions[14] = 0
    impressions[21] = 0
    impressions[12] = 70
    impressions[19] = 70
    impressions[26] = null
    impressions[27] = null
    const d = diagnose(search(impressions, flat(1)))
    expect(d.areas.google).toMatchObject({ impressions: 70, previousImpressions: 70, change: 0 })
  })

  it('without a single impression in 28 days is not showing yet', () => {
    expect(diagnose(search(flat(0), flat(0), Array(28).fill(null))).areas.google).toMatchObject({
      status: 'warn',
      code: 'not_showing',
    })
  })
})

describe('AI answers', () => {
  it('that cite the site nowhere are absent, with how many answers were read', () => {
    const input: DiagnosisInput = {
      ...healthy(),
      geo: {
        state: 'ok',
        value: {
          engines: ['chatgpt', 'gemini'],
          prompts: [
            { id: 'p1', prompt: 'a', cited: [false, false] },
            { id: 'p2', prompt: 'b', cited: [false, null] },
          ],
          askedAt: '2026-12-10T00:00:00Z',
        },
      },
    }
    const d = diagnose(input)
    expect(d.areas.ai).toEqual({
      status: 'bad',
      code: 'absent',
      cited: 0,
      asked: 3,
      engines: [
        { engine: 'chatgpt', cited: 0, asked: 2 },
        { engine: 'gemini', cited: 0, asked: 1 },
      ],
    })
    expect(d.headline).toContainEqual({ code: 'ai_not_cited', asked: 3 })
    expect(d.actions).toContainEqual({ kind: 'get_cited', to: '/geo', cited: 0, asked: 3 })
  })

  it('with one citation are cited', () => {
    expect(diagnose(healthy()).areas.ai).toMatchObject({ status: 'good', cited: 1, asked: 3 })
  })
})

describe('site health', () => {
  const audit = (findings: { kind: string; count: number }[]): DiagnosisInput => ({
    ...healthy(),
    audit: { state: 'ok', value: { finishedAt: null, findings } },
  })

  it('with open findings needs fixes', () => {
    const d = diagnose(
      audit([
        { kind: 'long_title', count: 5 },
        { kind: 'duplicate_h1', count: 2 },
      ]),
    )
    expect(d.areas.site).toEqual({ status: 'warn', code: 'fixes', open: 7, broken: 0 })
    expect(d.headline).toContainEqual({ code: 'audit_open', count: 7 })
    expect(d.actions).toContainEqual({ kind: 'fix_seo', to: '/seo', count: 7 })
  })

  it('with a page that errors or a broken link is broken', () => {
    const d = diagnose(audit([{ kind: 'broken_link', count: 1 }]))
    expect(d.areas.site).toMatchObject({ status: 'bad', code: 'broken', open: 1, broken: 1 })
  })
})

describe('a missing source', () => {
  it('is unknown, never good, and the level is never good', () => {
    const input: DiagnosisInput = {
      ...healthy(),
      visits: { state: 'missing', reason: 'not_configured' },
      signups: { state: 'missing', reason: 'not_connected' },
      search: { state: 'missing', reason: 'not_connected' },
      geo: { state: 'missing', reason: 'no_prompts' },
      audit: { state: 'missing', reason: 'no_audit' },
    }
    const d = diagnose(input)
    for (const area of Object.values(d.areas)) {
      expect(area.status).toBe('unknown')
      expect(area.code).toBe('missing')
    }
    expect(d.level).toBe('attention')
    expect(d.headline).toContainEqual({ code: 'source_missing', area: 'visits' })
    expect(d.actions).toContainEqual({ kind: 'connect_cloudflare', to: '/setup' })
  })

  it('that failed is unknown too, and asks for no connection', () => {
    const input: DiagnosisInput = {
      ...healthy(),
      visits: { state: 'missing', reason: 'Cloudflare 502' },
    }
    const d = diagnose(input)
    expect(d.areas.visits.status).toBe('unknown')
    expect(d.actions.map((a) => a.kind)).not.toContain('connect_cloudflare')
  })

  it('a GEO run whose answers all failed is unknown', () => {
    const input: DiagnosisInput = {
      ...healthy(),
      geo: {
        state: 'ok',
        value: {
          engines: ['chatgpt'],
          prompts: [{ id: 'p', prompt: 'a', cited: [null] }],
          askedAt: '2026-12-10T00:00:00Z',
        },
      },
    }
    expect(diagnose(input).areas.ai.status).toBe('unknown')
  })
})

describe('what waits for the owner', () => {
  const needs = (list: OverviewNeed[]): DiagnosisInput => ({ ...healthy(), needs: list })

  it('makes the level critical when runs failed or the agents cannot run', () => {
    expect(diagnose(needs([{ kind: 'failed_runs', count: 2 }])).level).toBe('critical')
    expect(diagnose(needs([{ kind: 'failed_cards', count: 1 }])).level).toBe('critical')
    expect(diagnose(needs([{ kind: 'chatgpt' }])).level).toBe('critical')
  })

  it('makes the level ask for attention when cards wait', () => {
    const d = diagnose(needs([{ kind: 'cards', count: 4 }]))
    expect(d.level).toBe('attention')
    expect(d.actions).toEqual([{ kind: 'review_cards', to: '/queue', count: 4 }])
  })

  it('turns each connection into an action on Setup', () => {
    const d = diagnose(
      needs([
        { kind: 'google', reason: 'missing_permission' },
        { kind: 'connect', platform: 'linkedin' },
      ]),
    )
    expect(d.actions).toEqual([
      { kind: 'connect_google', to: '/setup', reason: 'missing_permission' },
      { kind: 'connect_social', to: '/setup', platform: 'linkedin' },
    ])
  })
})

describe('the ranking', () => {
  /** Everything wrong at once. */
  function everything(): DiagnosisInput {
    return {
      ...healthy(),
      needs: [
        { kind: 'cards', count: 3 },
        { kind: 'failed_runs', count: 1 },
        { kind: 'connect', platform: 'x' },
      ],
      visits: { state: 'ok', value: { daily: windows(600, 200) } },
      signups: { state: 'ok', value: { daily: flat(0) } },
      published: { days: [], weeks: [] },
      geo: {
        state: 'ok',
        value: {
          engines: ['chatgpt'],
          prompts: [{ id: 'p', prompt: 'a', cited: [false] }],
          askedAt: '2026-12-10T00:00:00Z',
        },
      },
      audit: {
        state: 'ok',
        value: { finishedAt: null, findings: [{ kind: 'long_title', count: 12 }] },
      },
    }
  }

  it(`keeps at most ${MAX_ACTIONS} actions, failed runs and waiting cards before growth`, () => {
    expect(kinds(everything())).toEqual(['fix_failed_runs', 'review_cards', 'publish'])
  })

  it('puts publishing, then AI answers, then SEO when nothing is broken or waiting', () => {
    const input = { ...everything(), needs: [] }
    expect(kinds(input)).toEqual(['publish', 'get_cited', 'fix_seo'])
  })

  it('keeps every action kind in the rank', () => {
    expect(new Set(ACTION_RANK).size).toBe(ACTION_RANK.length)
    expect(ACTION_RANK).toHaveLength(12)
  })

  it('leads the headline with what failed, then the biggest growth facts, three at most', () => {
    const d = diagnose(everything())
    expect(d.level).toBe('critical')
    expect(d.headline).toEqual([
      { code: 'failed_runs', count: 1 },
      { code: 'visits_fell', percent: 67, recent: 200, previous: 600 },
      { code: 'no_publications', previous: 0 },
    ])
  })

  it('without failures, tells the growth story in order of weight', () => {
    expect(codes({ ...everything(), needs: [] })).toEqual([
      'visits_fell',
      'no_publications',
      'ai_not_cited',
    ])
  })
})
