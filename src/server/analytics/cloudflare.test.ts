import { describe, expect, it, vi } from 'vitest'

import {
  cloudflareConfig,
  fetchShortLinkClicks,
  fetchSignups,
  fetchVisits,
  siteHosts,
  visitsKeptFrom,
  weeklyClicks,
  weeklyReport,
  weekStart,
} from './cloudflare'

const base = { token: 't', accountId: 'acc' }

describe('the week a day belongs to', () => {
  it('starts on Monday', () => {
    expect(weekStart('2026-12-03')).toBe('2026-11-30') // a Thursday
    expect(weekStart('2026-11-30')).toBe('2026-11-30') // the Monday itself
    expect(weekStart('2026-12-06')).toBe('2026-11-30') // the Sunday after
  })
})

describe('visits from Cloudflare Web Analytics', () => {
  it('asks the GraphQL API for page loads per day of the project hosts and reads visits and page views', async () => {
    let sent: { query: string; variables: Record<string, unknown> } | undefined
    const rows = await fetchVisits({
      ...base,
      hosts: ['www.acme.test', 'acme.test'],
      from: '2026-11-30',
      to: '2026-12-03',
      fetch: async (url, init) => {
        expect(url).toBe('https://api.cloudflare.com/client/v4/graphql')
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer t')
        sent = JSON.parse(String(init?.body))
        return Response.json({
          data: {
            viewer: {
              accounts: [
                {
                  rumPageloadEventsAdaptiveGroups: [
                    { count: 551, sum: { visits: 486 }, dimensions: { date: '2026-11-30' } },
                    { count: 29, sum: { visits: 24 }, dimensions: { date: '2026-12-03' } },
                  ],
                },
              ],
            },
          },
        })
      },
    })
    expect(sent?.query).toContain('rumPageloadEventsAdaptiveGroups')
    expect(sent?.query).toContain('requestHost_in: $hosts')
    // Page loads Cloudflare marks as automated are not visits (#342).
    expect(sent?.query).toContain('bot: 0')
    expect(sent?.variables).toMatchObject({
      account: 'acc',
      hosts: ['www.acme.test', 'acme.test'],
      from: '2026-11-30',
    })
    expect(rows).toEqual([
      { day: '2026-11-30', pageViews: 551, visits: 486 },
      { day: '2026-12-03', pageViews: 29, visits: 24 },
    ])
  })

  it('splits a range wider than Cloudflare allows into windows of at most 91 days', async () => {
    const windows: { from: string; to: string }[] = []
    const rows = await fetchVisits({
      ...base,
      hosts: ['acme.test'],
      from: '2025-12-08',
      to: '2026-12-05',
      fetch: async (_url, init) => {
        const { from, to } = JSON.parse(String(init?.body)).variables
        windows.push({ from, to })
        return Response.json({
          data: {
            viewer: {
              accounts: [
                {
                  rumPageloadEventsAdaptiveGroups: [
                    { count: 2, sum: { visits: 1 }, dimensions: { date: to } },
                  ],
                },
              ],
            },
          },
        })
      },
    })
    const days = (w: { from: string; to: string }) =>
      (Date.parse(w.to) - Date.parse(w.from)) / 86_400_000 + 1
    expect(windows.length).toBeGreaterThan(1)
    expect(windows.every((w) => days(w) <= 91)).toBe(true)
    expect(windows[0]!.from).toBe('2025-12-08')
    expect(windows.at(-1)!.to).toBe('2026-12-05')
    for (let i = 1; i < windows.length; i++) {
      expect(Date.parse(windows[i]!.from) - Date.parse(windows[i - 1]!.to)).toBe(86_400_000)
    }
    expect(rows.map((r) => r.day)).toEqual(windows.map((w) => w.to))
  })

  it('fails with the error the API returns', async () => {
    await expect(
      fetchVisits({
        ...base,
        hosts: ['acme.test'],
        from: '2026-11-30',
        to: '2026-12-03',
        fetch: async () => Response.json({ data: null, errors: [{ message: 'not authorized' }] }),
      }),
    ).rejects.toThrow(/Cloudflare Web Analytics query failed: not authorized/)
  })

  it('refuses a range that is not two days, before asking Cloudflare', async () => {
    const fetch = vi.fn()
    await expect(
      fetchVisits({ ...base, hosts: ['acme.test'], from: 'a', to: 'b', fetch }),
    ).rejects.toThrow(/not two YYYY-MM-DD days: a\.\.b/)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('sign ups from the waiting list', () => {
  it('asks D1 for counts per day and source only, never for an address', async () => {
    let sql = ''
    const rows = await fetchSignups({
      ...base,
      databaseId: 'db',
      from: '2026-11-01',
      fetch: async (url, init) => {
        expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acc/d1/database/db/query')
        const body = JSON.parse(String(init?.body))
        sql = body.sql
        expect(body.params).toEqual(['2026-11-01'])
        return Response.json({
          success: true,
          result: [{ results: [{ day: '2026-11-30', source: 'direct', signups: 1 }] }],
        })
      },
    })
    expect(sql).toMatch(/COUNT\(\*\)/)
    expect(sql).toMatch(/GROUP BY/)
    expect(sql).not.toMatch(/\bemail\b|\bnote\b|SELECT \*/i)
    expect(rows).toEqual([{ day: '2026-11-30', source: 'direct', signups: 1 }])
  })

  it('fails with the error D1 returns', async () => {
    await expect(
      fetchSignups({
        ...base,
        databaseId: 'db',
        from: 'x',
        fetch: async () =>
          Response.json(
            { success: false, errors: [{ message: 'no such table' }] },
            { status: 400 },
          ),
      }),
    ).rejects.toThrow(/D1 query failed \(400\): no such table/)
  })
})

describe('the weekly report', () => {
  it('adds visits and sign ups per week, by source, with the conversion rate', () => {
    const report = weeklyReport(
      [
        { day: '2026-11-30', pageViews: 551, visits: 486 },
        { day: '2026-12-03', pageViews: 29, visits: 24 },
        { day: '2026-11-24', pageViews: 10, visits: 8 },
      ],
      [
        { day: '2026-11-30', source: 'direct', signups: 1 },
        { day: '2026-12-02', source: 'x', signups: 2 },
      ],
    )
    expect(report).toEqual([
      { week: '2026-11-23', visits: 8, pageViews: 10, signups: 0, bySource: {}, conversion: 0 },
      {
        week: '2026-11-30',
        visits: 510,
        pageViews: 580,
        signups: 3,
        bySource: { direct: 1, x: 2 },
        conversion: 3 / 510,
      },
    ])
  })

  it('has no conversion rate for a week without visits', () => {
    expect(
      weeklyReport([], [{ day: '2026-12-01', source: 'x', signups: 1 }])[0].conversion,
    ).toBeNull()
  })
})

describe('the hosts of a project site', () => {
  it('are the host of the address and its www twin', () => {
    expect(siteHosts('https://www.getloopscale.com/')).toEqual([
      'www.getloopscale.com',
      'getloopscale.com',
    ])
    expect(siteHosts('https://acme.pages.dev/')).toEqual(['acme.pages.dev', 'www.acme.pages.dev'])
  })
})

describe('the weekly report without a sign up source', () => {
  it('leaves sign ups and conversion unknown instead of zero', () => {
    expect(weeklyReport([{ day: '2026-12-01', pageViews: 5, visits: 4 }], null)).toEqual([
      {
        week: '2026-11-30',
        visits: 4,
        pageViews: 5,
        signups: null,
        bySource: {},
        conversion: null,
      },
    ])
  })
})

describe('the visits Cloudflare keeps', () => {
  it('start on the first Monday inside the 26 weeks it keeps', () => {
    // 2026-12-05 minus 182 days is Saturday 2026-06-06.
    expect(visitsKeptFrom('2026-12-05')).toBe('2026-06-08')
    // When that day is a Monday, it is the start.
    expect(visitsKeptFrom('2026-11-30')).toBe('2026-06-01')
  })
})

describe('the configuration', () => {
  it('names every missing credential', () => {
    expect(cloudflareConfig({ CLOUDFLARE_API_TOKEN: 't' })).toEqual({
      missing: ['CLOUDFLARE_ACCOUNT_ID'],
    })
  })

  it('needs only the token and the account, since each project brings its own site', () => {
    expect(cloudflareConfig({ CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a' })).toEqual({
      config: { token: 't', accountId: 'a' },
    })
  })
})

describe('short link clicks from D1', () => {
  const d1 = (answers: unknown[][]) => {
    const sent: { sql: string; params: unknown[] }[] = []
    return {
      sent,
      fetch: async (_url: string, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)))
        return Response.json({ success: true, result: [{ results: answers[sent.length - 1] }] })
      },
    }
  }

  it('reads the clicks per day and post since the first day', async () => {
    const db = d1([
      [{ name: 'short_link_clicks' }],
      [{ day: '2026-12-21', channel: 'devto', page: 'loopzero', piece: 'series-01', clicks: '2' }],
    ])
    const rows = await fetchShortLinkClicks({
      ...base,
      databaseId: 'db',
      from: '2026-12-01',
      fetch: db.fetch,
    })
    expect(rows).toEqual([
      { day: '2026-12-21', channel: 'devto', page: 'loopzero', piece: 'series-01', clicks: 2 },
    ])
    expect(db.sent[1]!.params).toEqual(['2026-12-01'])
    expect(db.sent[1]!.sql).toMatch(/FROM short_link_clicks/)
  })

  it('answers null, not zero, when the database has no clicks table', async () => {
    const db = d1([[]])
    expect(
      await fetchShortLinkClicks({
        ...base,
        databaseId: 'db',
        from: '2026-12-01',
        fetch: db.fetch,
      }),
    ).toBeNull()
    expect(db.sent).toHaveLength(1)
  })

  it('fails with the D1 message when the query is refused', async () => {
    await expect(
      fetchShortLinkClicks({
        ...base,
        databaseId: 'db',
        from: '2026-12-01',
        fetch: async () =>
          Response.json({ success: false, errors: [{ message: 'no access' }] }, { status: 403 }),
      }),
    ).rejects.toThrow(/D1 query failed \(403\): no access/)
  })

  it('adds the clicks up per week and post', () => {
    expect(
      weeklyClicks([
        { day: '2026-12-21', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 1 },
        { day: '2026-12-23', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 2 },
        { day: '2026-12-22', channel: 'devto', page: 'loopzero', piece: 'series-02', clicks: 4 },
        { day: '2026-12-28', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 1 },
      ]),
    ).toEqual([
      { week: '2026-12-21', channel: 'devto', page: 'loopzero', piece: 'series-02', clicks: 4 },
      { week: '2026-12-21', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 3 },
      { week: '2026-12-28', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 1 },
    ])
  })
})
