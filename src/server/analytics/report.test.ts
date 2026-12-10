import { describe, expect, it } from 'vitest'

import { analyticsReport } from './report'

const config = { token: 't', accountId: 'a' }
const hosts = ['acme.test', 'www.acme.test']

describe('the analytics report', () => {
  it('asks for the last N weeks and joins visits, sign ups and what was published', async () => {
    const asked: string[] = []
    const report = await analyticsReport({
      weeks: 2,
      today: '2026-12-03',
      cloudflare: { config },
      hosts,
      visits: async ({ from, to }) => {
        asked.push(`visits ${from}..${to}`)
        return [{ day: '2026-12-01', pageViews: 12, visits: 10 }]
      },
      signups: async ({ from }) => {
        asked.push(`signups ${from}`)
        return [{ day: '2026-12-02', source: 'x', signups: 1 }]
      },
      published: async (from) => {
        asked.push(`published ${from}`)
        return [{ week: '2026-11-30', agent: 'writer', channel: 'blog', published: 1 }]
      },
      searchConsole: async ({ from, to }) => {
        asked.push(`search ${from}..${to}`)
        return { state: 'not_connected' }
      },
    })
    expect(asked).toEqual([
      'visits 2026-11-23..2026-12-03',
      'signups 2026-11-23',
      'search 2026-11-23..2026-12-03',
      'published 2026-11-23',
    ])
    expect(report).toEqual({
      from: '2026-11-23',
      cloudflare: {
        state: 'ok',
        signupsConnected: true,
        weeks: [
          {
            week: '2026-11-30',
            visits: 10,
            pageViews: 12,
            signups: 1,
            bySource: { x: 1 },
            conversion: 0.1,
          },
        ],
      },
      searchConsole: { state: 'not_connected' },
      published: [{ week: '2026-11-30', agent: 'writer', channel: 'blog', published: 1 }],
    })
  })

  it('asks Cloudflare only for the weeks it keeps, and leaves older weeks without visits', async () => {
    const asked: string[] = []
    const report = await analyticsReport({
      weeks: 52,
      today: '2026-12-05',
      cloudflare: { config },
      hosts,
      visits: async ({ from, to }) => {
        asked.push(`visits ${from}..${to}`)
        return [{ day: '2026-06-09', pageViews: 4, visits: 3 }]
      },
      signups: async () => [{ day: '2026-01-14', source: 'direct', signups: 2 }],
      published: async () => [],
      searchConsole: async () => ({ state: 'not_connected' }),
    })
    expect(asked).toEqual(['visits 2026-06-08..2026-12-05'])
    if (report.cloudflare.state !== 'ok') throw new Error(report.cloudflare.state)
    expect(report.cloudflare.weeks).toEqual([
      {
        week: '2026-01-12',
        visits: null,
        pageViews: null,
        signups: 2,
        bySource: { direct: 2 },
        conversion: null,
      },
      { week: '2026-06-08', visits: 3, pageViews: 4, signups: 0, bySource: {}, conversion: 0 },
    ])
  })

  it('says which variables are missing instead of calling Cloudflare', async () => {
    const report = await analyticsReport({
      weeks: 1,
      today: '2026-12-03',
      cloudflare: { missing: ['CLOUDFLARE_ACCOUNT_ID'] },
      hosts,
      visits: async () => {
        throw new Error('must not be called')
      },
      signups: async () => {
        throw new Error('must not be called')
      },
      published: async () => [],
      searchConsole: async () => ({ state: 'not_connected' }),
    })
    expect(report.cloudflare).toEqual({
      state: 'not_configured',
      missing: ['CLOUDFLARE_ACCOUNT_ID'],
    })
  })

  it('shows a Cloudflare failure on the page and still returns what was published', async () => {
    const report = await analyticsReport({
      weeks: 1,
      today: '2026-12-03',
      cloudflare: { config },
      hosts,
      visits: async () => {
        throw new Error('Cloudflare Web Analytics query failed: not authorized')
      },
      signups: async () => [],
      published: async () => [{ week: '2026-11-30', agent: 'x', channel: 'x', published: 2 }],
      searchConsole: async () => ({ state: 'not_connected' }),
    })
    expect(report.cloudflare).toEqual({
      state: 'failed',
      error: 'Cloudflare Web Analytics query failed: not authorized',
    })
    expect(report.published).toHaveLength(1)
  })

  it('leaves sign ups unknown for a project without a sign up source, without asking for them', async () => {
    const report = await analyticsReport({
      weeks: 1,
      today: '2026-12-03',
      cloudflare: { config },
      hosts,
      visits: async () => [{ day: '2026-12-01', pageViews: 12, visits: 10 }],
      signups: null,
      published: async () => [],
      searchConsole: async () => ({ state: 'not_connected' }),
    })
    expect(report.cloudflare).toEqual({
      state: 'ok',
      signupsConnected: false,
      weeks: [
        {
          week: '2026-11-30',
          visits: 10,
          pageViews: 12,
          signups: null,
          bySource: {},
          conversion: null,
        },
      ],
    })
  })

  it('says Web Analytics has nothing for the project hosts, instead of showing zero visits', async () => {
    const report = await analyticsReport({
      weeks: 2,
      today: '2026-12-03',
      cloudflare: { config },
      hosts,
      visits: async () => [],
      signups: null,
      published: async () => [],
      searchConsole: async () => ({ state: 'not_connected' }),
    })
    expect(report.cloudflare).toEqual({ state: 'no_data', hosts })
  })
})
