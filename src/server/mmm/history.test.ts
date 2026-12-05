import { describe, expect, it } from 'vitest'

import { assembleWeeks, completeWeeks, modelWeeks, type RecordedWeek } from './history'

describe('the complete weeks of a history', () => {
  it('ends with the week before the current one, oldest first, all Mondays', () => {
    expect(completeWeeks('2026-12-05', 3)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23'])
    // On a Monday, the week that just began is not complete yet.
    expect(completeWeeks('2026-11-30', 1)).toEqual(['2026-11-23'])
  })
})

describe('assembling the weeks', () => {
  const weeks = ['2026-11-16', '2026-11-23']

  it('adds sign ups, items per channel, visits and clicks into their week', () => {
    const rows = assembleWeeks(weeks, {
      signups: [
        { day: '2026-11-17', source: 'direct', signups: 2 },
        { day: '2026-11-22', source: 'x', signups: 1 },
        { day: '2026-11-25', source: 'direct', signups: 4 },
      ],
      published: [
        { week: '2026-11-16', agent: 'writer', channel: 'blog', published: 2 },
        { week: '2026-11-16', agent: 'social', channel: 'blog', published: 1 },
        { week: '2026-11-23', agent: 'x', channel: 'x', published: 3 },
      ],
      visits: [{ day: '2026-11-18', pageViews: 9, visits: 7 }],
      search: [{ week: '2026-11-23', clicks: 5, impressions: 40, position: 8 }],
    })
    expect(rows).toEqual([
      { week: '2026-11-16', signups: 3, published: { blog: 3 }, visits: 7, searchClicks: 0 },
      { week: '2026-11-23', signups: 4, published: { x: 3 }, visits: 0, searchClicks: 5 },
    ])
  })

  it('has no visits for the weeks before Cloudflare keeps them', () => {
    const rows = assembleWeeks(weeks, {
      signups: [],
      published: [],
      visits: [{ day: '2026-11-24', pageViews: 3, visits: 2 }],
      visitsFrom: '2026-11-23',
      search: null,
    })
    expect(rows.map((r) => r.visits)).toEqual([null, 2])
  })

  it('keeps every week, with nulls for a source that gave nothing, and drops days outside', () => {
    const rows = assembleWeeks(weeks, {
      signups: [{ day: '2026-12-01', source: 'direct', signups: 9 }],
      published: [],
      visits: null,
      search: null,
    })
    expect(rows).toEqual([
      { week: '2026-11-16', signups: 0, published: {}, visits: null, searchClicks: null },
      { week: '2026-11-23', signups: 0, published: {}, visits: null, searchClicks: null },
    ])
  })
})

describe('the history the model reads', () => {
  const row = (week: string, signups: number, published: Record<string, number> = {}) =>
    ({ week, signups, published, visits: null, searchClicks: null }) satisfies RecordedWeek

  it('starts at the first week anything happened, and keeps quiet weeks after it', () => {
    expect(
      modelWeeks([
        row('2026-11-02', 0),
        row('2026-11-09', 0, { blog: 0 }),
        row('2026-11-16', 0, { blog: 2 }),
        row('2026-11-23', 0),
        row('2026-11-30', 1),
      ]),
    ).toEqual([
      { week: '2026-11-16', outcome: 0, media: { blog: 2 } },
      { week: '2026-11-23', outcome: 0, media: {} },
      { week: '2026-11-30', outcome: 1, media: {} },
    ])
  })

  it('is empty while nothing happened', () => {
    expect(modelWeeks([row('2026-11-02', 0)])).toEqual([])
  })
})
