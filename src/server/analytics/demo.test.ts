import { describe, expect, it } from 'vitest'

import { analyticsReport } from './report'
import {
  DEMO_SEARCH_LAG_DAYS,
  DEMO_SITE,
  demoAnalytics,
  demoDaily,
  demoDataEnabled,
  demoDays,
} from './demo'

const today = '2026-12-12'
const noPublished = async () => []

describe('the sample data switch', () => {
  it('is off unless LOOPGTM_DEMO_DATA says 1 or true', () => {
    expect(demoDataEnabled({})).toBe(false)
    expect(demoDataEnabled({ LOOPGTM_DEMO_DATA: '0' })).toBe(false)
    expect(demoDataEnabled({ LOOPGTM_DEMO_DATA: 'false' })).toBe(false)
    expect(demoDataEnabled({ LOOPGTM_DEMO_DATA: '1' })).toBe(true)
    expect(demoDataEnabled({ LOOPGTM_DEMO_DATA: 'TRUE' })).toBe(true)
  })

  it('refuses a value it does not understand instead of guessing', () => {
    expect(() => demoDataEnabled({ LOOPGTM_DEMO_DATA: 'yes' })).toThrow(/LOOPGTM_DEMO_DATA/)
  })
})

describe('the sample days', () => {
  it('reads the same numbers for the same day every time', () => {
    const range = { from: '2026-11-01', to: today }
    expect(demoDays(range, today)).toEqual(demoDays(range, today))
  })

  it('stops at today and leaves Search Console behind by its lag', () => {
    const days = demoDays({ from: '2026-12-01', to: '2026-12-31' }, today)
    expect(days.visits.at(-1)!.day).toBe(today)
    expect(days.search.at(-1)!.day).toBe(`2026-12-${12 - DEMO_SEARCH_LAG_DAYS}`)
  })
})

describe('the sample analytics', () => {
  it('reports twelve weeks that grow, with the site marked as sample data', async () => {
    const view = await demoAnalytics({ weeks: 12, today, published: noPublished })
    if (view.cloudflare.state !== 'ok') throw new Error(`cloudflare is ${view.cloudflare.state}`)
    if (view.searchConsole.state !== 'ok') throw new Error(`search is ${view.searchConsole.state}`)
    expect(view.searchConsole.site).toBe('brewline.example')
    expect(view.sample).toBe('sample data')

    const weeks = view.cloudflare.weeks
    expect(weeks).toHaveLength(12)
    const first = weeks[0]!
    const lastComplete = weeks.at(-2)!
    expect(lastComplete.visits!).toBeGreaterThan(first.visits! * 5)
    expect(lastComplete.signups!).toBeGreaterThan(first.signups! * 5)
    for (const week of weeks) {
      const bySource = Object.values(week.bySource).reduce((a, b) => a + b, 0)
      expect(bySource).toBe(week.signups)
    }

    const search = view.searchConsole.weeks
    expect(search.at(-2)!.clicks).toBeGreaterThan(search[0]!.clicks * 5)
    expect(search.at(-2)!.position!).toBeLessThan(search[0]!.position!)
  })

  it('goes through the same weekly report as the real sources', async () => {
    const view = await demoAnalytics({ weeks: 4, today, published: noPublished })
    const direct = await analyticsReport({
      weeks: 4,
      today,
      cloudflare: { config: { token: 'sample', accountId: 'sample' } },
      hosts: [],
      visits: async (range) => demoDays(range, today).visits,
      signups: async ({ from }) => demoDays({ from, to: today }, today).signups,
      clicks: null,
      published: noPublished,
      searchConsole: async () => view.searchConsole,
    })
    expect(view.cloudflare).toEqual(direct.cloudflare)
  })

  it('answers the overview with every day of the range', () => {
    const daily = demoDaily({ from: '2026-12-06', to: today }, today)
    if (daily.visits.state !== 'ok') throw new Error('visits missing')
    expect(daily.visits.days.map((d) => d.day)).toEqual([
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ])
    expect(daily.search).toMatchObject({ state: 'ok', site: DEMO_SITE })
  })
})
