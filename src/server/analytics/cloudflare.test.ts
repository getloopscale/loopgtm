import { describe, expect, it } from 'vitest'

import { cloudflareConfig, fetchSignups, fetchVisits, weeklyReport, weekStart } from './cloudflare'

const base = { token: 't', accountId: 'acc' }

describe('the week a day belongs to', () => {
  it('starts on Monday', () => {
    expect(weekStart('2026-12-03')).toBe('2026-11-30') // a Thursday
    expect(weekStart('2026-11-30')).toBe('2026-11-30') // the Monday itself
    expect(weekStart('2026-12-06')).toBe('2026-11-30') // the Sunday after
  })
})

describe('visits from Cloudflare Web Analytics', () => {
  it('asks the GraphQL API for page loads per day of the site and reads visits and page views', async () => {
    let sent: { query: string; variables: Record<string, string> } | undefined
    const rows = await fetchVisits({
      ...base,
      siteTag: 'site',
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
    expect(sent?.variables).toMatchObject({ account: 'acc', site: 'site', from: '2026-11-30' })
    expect(rows).toEqual([
      { day: '2026-11-30', pageViews: 551, visits: 486 },
      { day: '2026-12-03', pageViews: 29, visits: 24 },
    ])
  })

  it('fails with the error the API returns', async () => {
    await expect(
      fetchVisits({
        ...base,
        siteTag: 's',
        from: 'a',
        to: 'b',
        fetch: async () => Response.json({ data: null, errors: [{ message: 'not authorized' }] }),
      }),
    ).rejects.toThrow(/Cloudflare Web Analytics query failed: not authorized/)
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

describe('the configuration', () => {
  it('names every missing variable', () => {
    expect(cloudflareConfig({ CLOUDFLARE_API_TOKEN: 't' })).toEqual({
      missing: [
        'CLOUDFLARE_ACCOUNT_ID',
        'CLOUDFLARE_WEB_ANALYTICS_SITE_TAG',
        'CLOUDFLARE_WAITLIST_DATABASE_ID',
      ],
    })
  })

  it('reads all four when they are set', () => {
    expect(
      cloudflareConfig({
        CLOUDFLARE_API_TOKEN: 't',
        CLOUDFLARE_ACCOUNT_ID: 'a',
        CLOUDFLARE_WEB_ANALYTICS_SITE_TAG: 's',
        CLOUDFLARE_WAITLIST_DATABASE_ID: 'd',
      }),
    ).toEqual({ config: { token: 't', accountId: 'a', siteTag: 's', databaseId: 'd' } })
  })
})
