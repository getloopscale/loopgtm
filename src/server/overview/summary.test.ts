import { describe, expect, it } from 'vitest'

import { geoSummary, keywordMoves, lastFullWeek, needsOf, weekMetric } from './summary'

describe('the week the overview counts', () => {
  it('is the last full Monday to Sunday week before today', () => {
    expect(lastFullWeek('2026-12-07')).toBe('2026-11-30') // a Monday
    expect(lastFullWeek('2026-12-13')).toBe('2026-11-30') // the Sunday after
    expect(lastFullWeek('2026-12-14')).toBe('2026-12-07')
  })
})

describe('a weekly number next to the week before', () => {
  const weeks = [
    { week: '2026-11-16', n: 4 },
    { week: '2026-11-23', n: 10 },
    { week: '2026-11-30', n: 12 },
    { week: '2026-12-07', n: 3 }, // the current week, still running
  ]

  it('takes the last full week and the one before it, and the full weeks as the trend', () => {
    expect(weekMetric(weeks, '2026-11-30', (w) => w.n)).toEqual({
      current: 12,
      previous: 10,
      series: [4, 10, 12],
    })
  })

  it('counts a week with no row as unknown, not as zero', () => {
    expect(weekMetric([{ week: '2026-11-30', n: 5 }], '2026-11-30', (w) => w.n)).toEqual({
      current: 5,
      previous: null,
      series: [5],
    })
  })

  it('keeps a null value as unknown', () => {
    expect(weekMetric([{ week: '2026-11-30', n: null }], '2026-11-30', (w) => w.n)).toEqual({
      current: null,
      previous: null,
      series: [],
    })
  })
})

describe('tracked keywords that moved', () => {
  const day = (d: string, position: number) => ({ day: d, position })

  it('compares the latest position with the one a week earlier, lower being better', () => {
    expect(
      keywordMoves([
        { days: [day('2026-11-29', 12), day('2026-12-06', 8)] }, // up
        { days: [day('2026-11-29', 5), day('2026-12-06', 9)] }, // down
        { days: [day('2026-11-29', 7), day('2026-12-06', 7)] }, // same
        { days: [day('2026-12-06', 3)] }, // too new to compare
        { days: [] },
      ]),
    ).toEqual({ tracked: 5, up: 1, down: 1 })
  })

  it('uses the latest day at least a week before, when the exact day is missing', () => {
    expect(
      keywordMoves([
        { days: [day('2026-11-20', 20), day('2026-11-28', 15), day('2026-12-06', 10)] },
      ]),
    ).toEqual({ tracked: 1, up: 1, down: 0 })
  })
})

describe('how often each AI assistant cites the site', () => {
  it("counts each prompt's latest answer per engine, skipping failed answers", () => {
    const answer = (
      engine: string,
      askedAt: string,
      domainCited: boolean | null,
      error?: string,
    ) => ({
      engine,
      askedAt: new Date(askedAt),
      domainCited,
      error: error ?? null,
    })
    expect(
      geoSummary([
        {
          answers: [
            answer('chatgpt', '2026-12-06', true),
            answer('chatgpt', '2026-12-01', false),
            answer('gemini', '2026-12-06', false),
          ],
        },
        {
          answers: [
            answer('chatgpt', '2026-12-06', false),
            answer('gemini', '2026-12-06', null, 'quota'),
            answer('gemini', '2026-12-01', true),
          ],
        },
      ]),
    ).toEqual([
      { engine: 'chatgpt', cited: 1, asked: 2 },
      { engine: 'gemini', cited: 1, asked: 2 },
    ])
  })
})

describe('what waits for the owner', () => {
  const base = {
    waitingCards: 0,
    failedCards: 0,
    failedRuns: 0,
    chatgptConnected: true,
    social: [] as { platform: 'linkedin' | 'x'; configured: boolean; connected: boolean }[],
    google: {
      state: 'connected',
      permissions: { searchConsole: true, analytics: true, ads: true },
    } as const,
  }

  it('is empty when everything is in order', () => {
    expect(needsOf(base)).toEqual([])
  })

  it('lists cards to approve first, then failures, then connections', () => {
    expect(
      needsOf({
        ...base,
        waitingCards: 3,
        failedCards: 1,
        failedRuns: 2,
        chatgptConnected: false,
        social: [
          { platform: 'linkedin', configured: true, connected: false },
          { platform: 'x', configured: false, connected: false },
        ],
        google: {
          state: 'connected',
          permissions: { searchConsole: true, analytics: true, ads: false },
        },
      }),
    ).toEqual([
      { kind: 'cards', count: 3 },
      { kind: 'failed_cards', count: 1 },
      { kind: 'failed_runs', count: 2 },
      { kind: 'chatgpt' },
      { kind: 'connect', platform: 'linkedin' },
      { kind: 'google', reason: 'missing_permission' },
    ])
  })

  it('asks to connect Google when it is configured but not connected, and says nothing when it is not configured', () => {
    expect(needsOf({ ...base, google: { state: 'not_connected' } })).toEqual([
      { kind: 'google', reason: 'not_connected' },
    ])
    expect(needsOf({ ...base, google: { state: 'not_configured' } })).toEqual([])
    expect(needsOf({ ...base, google: { state: 'failed' } })).toEqual([
      { kind: 'google', reason: 'failed' },
    ])
  })
})
