import { describe, expect, it, vi } from 'vitest'

import { GoogleNotConnectedError } from './oauth'
import {
  inspectUrl,
  searchConsoleDays,
  searchConsoleQueries,
  searchConsoleQueryDays,
  searchConsoleSite,
  searchConsoleState,
  searchConsoleWeeks,
  submitSitemap,
} from './search-console'

const SITES = 'https://www.googleapis.com/webmasters/v3/sites'

function api(sites: { siteUrl: string; permissionLevel: string }[], rows: unknown[] = []) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tok')
    if (url === SITES) return Response.json({ siteEntry: sites })
    if (url === `${SITES}/sc-domain%3Agetloopscale.com/searchAnalytics/query`) {
      expect(JSON.parse(String(init?.body))).toEqual({
        startDate: '2026-11-23',
        endDate: '2026-12-03',
        dimensions: ['date'],
        rowLimit: 1000,
      })
      return Response.json({ rows })
    }
    return Response.json({ error: { message: 'no route' } }, { status: 404 })
  })
}

describe('the Search Console property of a site', () => {
  it('prefers the exact URL prefix property, then the domain property without www', async () => {
    const both = api([
      { siteUrl: 'sc-domain:getloopscale.com', permissionLevel: 'siteOwner' },
      { siteUrl: 'https://www.getloopscale.com/', permissionLevel: 'siteFullUser' },
    ])
    expect(await searchConsoleSite('tok', 'https://www.getloopscale.com/', both)).toBe(
      'https://www.getloopscale.com/',
    )
    const domain = api([{ siteUrl: 'sc-domain:getloopscale.com', permissionLevel: 'siteOwner' }])
    expect(await searchConsoleSite('tok', 'https://www.getloopscale.com/', domain)).toBe(
      'sc-domain:getloopscale.com',
    )
  })

  it('ignores an unverified property and answers null when none fits', async () => {
    const fetch = api([
      { siteUrl: 'sc-domain:getloopscale.com', permissionLevel: 'siteUnverifiedUser' },
      { siteUrl: 'sc-domain:other.com', permissionLevel: 'siteOwner' },
    ])
    expect(await searchConsoleSite('tok', 'https://www.getloopscale.com/', fetch)).toBeNull()
  })
})

describe('clicks and impressions', () => {
  it('reads them per day and adds them up per week, with the average position weighted by impressions', async () => {
    const fetch = api(
      [],
      [
        { keys: ['2026-11-24'], clicks: 1, impressions: 10, position: 8 },
        { keys: ['2026-11-25'], clicks: 0, impressions: 30, position: 4 },
        { keys: ['2026-12-01'], clicks: 2, impressions: 20, position: 3 },
      ],
    )
    const days = await searchConsoleDays({
      token: 'tok',
      site: 'sc-domain:getloopscale.com',
      from: '2026-11-23',
      to: '2026-12-03',
      fetch,
    })
    expect(searchConsoleWeeks(days)).toEqual([
      { week: '2026-11-23', clicks: 1, impressions: 40, position: 5 },
      { week: '2026-11-30', clicks: 2, impressions: 20, position: 3 },
    ])
  })

  it('names what Google answered when the query fails', async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error: { message: 'User does not have sufficient permission' } },
        { status: 403 },
      ),
    )
    await expect(
      searchConsoleDays({ token: 'tok', site: 'sc-domain:x.com', from: 'a', to: 'b', fetch }),
    ).rejects.toThrow('Search Console query failed (403): User does not have sufficient permission')
  })
})

describe('the Search Console part of the analytics page', () => {
  const range = { from: '2026-11-23', to: '2026-12-03' }
  const site = 'https://www.getloopscale.com/'
  const configured = { GOOGLE_OAUTH_CLIENT_ID: 'i', GOOGLE_OAUTH_CLIENT_SECRET: 's' }

  it('names the missing variables before anything else', async () => {
    expect(await searchConsoleState({ ...range, siteUrl: site, env: {} })).toEqual({
      state: 'not_configured',
      missing: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    })
  })

  it('says Google is not connected yet', async () => {
    const token = async () => {
      throw new GoogleNotConnectedError()
    }
    expect(await searchConsoleState({ ...range, siteUrl: site, env: configured, token })).toEqual({
      state: 'not_connected',
    })
  })

  it('says when no verified property covers the site', async () => {
    const fetch = api([{ siteUrl: 'sc-domain:other.com', permissionLevel: 'siteOwner' }])
    const token = async () => 'tok'
    expect(
      await searchConsoleState({ ...range, siteUrl: site, env: configured, token, fetch }),
    ).toEqual({ state: 'no_property' })
  })

  it('returns the weeks of the property it found', async () => {
    const fetch = api(
      [{ siteUrl: 'sc-domain:getloopscale.com', permissionLevel: 'siteOwner' }],
      [{ keys: ['2026-12-01'], clicks: 2, impressions: 20, position: 3 }],
    )
    const token = async () => 'tok'
    expect(
      await searchConsoleState({ ...range, siteUrl: site, env: configured, token, fetch }),
    ).toEqual({
      state: 'ok',
      site: 'sc-domain:getloopscale.com',
      weeks: [{ week: '2026-11-30', clicks: 2, impressions: 20, position: 3 }],
    })
  })

  it('shows a failure with its message', async () => {
    const token = async () => {
      throw new Error('Google token request failed: invalid_grant')
    }
    expect(await searchConsoleState({ ...range, siteUrl: site, env: configured, token })).toEqual({
      state: 'failed',
      error: 'Google token request failed: invalid_grant',
    })
  })
})

describe('the Google position of one keyword', () => {
  it('asks for that exact query per day and reads clicks, impressions and position', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(`${SITES}/https%3A%2F%2Fwww.getloopscale.com%2F/searchAnalytics/query`)
      expect(JSON.parse(String(init?.body))).toEqual({
        startDate: '2026-11-30',
        endDate: '2026-12-02',
        dimensions: ['date'],
        dimensionFilterGroups: [
          { filters: [{ dimension: 'query', operator: 'equals', expression: 'deploy ai agent' }] },
        ],
        rowLimit: 1000,
      })
      return Response.json({
        rows: [{ keys: ['2026-12-01'], clicks: 1, impressions: 12, position: 8.5 }],
      })
    })
    const days = await searchConsoleQueryDays({
      token: 'tok',
      site: 'https://www.getloopscale.com/',
      query: 'deploy ai agent',
      from: '2026-11-30',
      to: '2026-12-02',
      fetch,
    })
    expect(days).toEqual([{ day: '2026-12-01', clicks: 1, impressions: 12, position: 8.5 }])
  })
})

describe('the searches the site already shows up for', () => {
  it('reads them by query for the period, most impressions first, with the position rounded', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(`${SITES}/sc-domain%3Agetloopscale.com/searchAnalytics/query`)
      expect(JSON.parse(String(init?.body))).toEqual({
        startDate: '2026-11-09',
        endDate: '2026-12-06',
        dimensions: ['query'],
        rowLimit: 250,
      })
      return Response.json({
        rows: [
          { keys: ['loopscale'], clicks: 3, impressions: 12, position: 1.04 },
          { keys: ['ai agent infrastructure'], clicks: 0, impressions: 40, position: 38.26 },
        ],
      })
    })
    expect(
      await searchConsoleQueries({
        token: 'tok',
        site: 'sc-domain:getloopscale.com',
        from: '2026-11-09',
        to: '2026-12-06',
        fetch,
      }),
    ).toEqual([
      { query: 'ai agent infrastructure', clicks: 0, impressions: 40, position: 38.3 },
      { query: 'loopscale', clicks: 3, impressions: 12, position: 1 },
    ])
  })
})

describe('telling Google about a new page', () => {
  it('submits the sitemap with a PUT on the property, without a body', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.method).toBe('PUT')
      expect(init?.body).toBeUndefined()
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tok')
      expect(url).toBe(
        `${SITES}/sc-domain%3Agetloopscale.com/sitemaps/https%3A%2F%2Fwww.getloopscale.com%2Fsitemap.xml`,
      )
      return new Response(null, { status: 204 })
    })
    await submitSitemap(
      'tok',
      'sc-domain:getloopscale.com',
      'https://www.getloopscale.com/sitemap.xml',
      fetch,
    )
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("fails with Google's message when the sign in may only read", async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error: { message: 'Request had insufficient authentication scopes.' } },
        { status: 403 },
      ),
    )
    await expect(
      submitSitemap('tok', 'sc-domain:getloopscale.com', 'https://x.com/sitemap.xml', fetch),
    ).rejects.toThrow(
      'Search Console update failed (403): Request had insufficient authentication scopes.',
    )
  })

  it('reads an indexed page as PASS from the URL Inspection API', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect')
      expect(init?.method).toBe('POST')
      expect(JSON.parse(String(init?.body))).toEqual({
        inspectionUrl: 'https://www.getloopscale.com/blog/a/',
        siteUrl: 'sc-domain:getloopscale.com',
        languageCode: 'en-US',
      })
      return Response.json({
        inspectionResult: {
          indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' },
        },
      })
    })
    expect(
      await inspectUrl(
        'tok',
        'sc-domain:getloopscale.com',
        'https://www.getloopscale.com/blog/a/',
        fetch,
      ),
    ).toEqual({
      url: 'https://www.getloopscale.com/blog/a/',
      indexed: true,
      verdict: 'PASS',
      coverage: 'Submitted and indexed',
    })
  })

  it('reads a page Google does not know as not indexed', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        inspectionResult: {
          indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'URL is unknown to Google' },
        },
      }),
    )
    const verdict = await inspectUrl(
      'tok',
      'sc-domain:getloopscale.com',
      'https://www.getloopscale.com/blog/b/',
      fetch,
    )
    expect(verdict).toMatchObject({ indexed: false, coverage: 'URL is unknown to Google' })
  })
})
