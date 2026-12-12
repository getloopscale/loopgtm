import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DailySources } from '../analytics/project'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { buildOverview, forgetOverviewCache, type OverviewDeps } from './build'

const url = process.env.DATABASE_URL
const NOW = new Date('2026-12-12T12:00:00Z') // the 28 complete days run 2026-11-14 to 2026-12-11
const at = (iso: string) => new Date(iso)

/** The launch on 2026-11-30, then 10 visits a day for the last 7 days. */
const daily: DailySources = {
  visits: {
    state: 'ok',
    days: [
      { day: '2026-11-13', pageViews: 900, visits: 900 }, // before the window
      { day: '2026-11-30', pageViews: 600, visits: 430 },
      { day: '2026-12-01', pageViews: 90, visits: 70 },
      ...['05', '06', '07', '08', '09', '10', '11'].map((d) => ({
        day: `2026-12-${d}`,
        pageViews: 12,
        visits: 10,
      })),
      { day: '2026-12-12', pageViews: 50, visits: 40 }, // today, still running
    ],
  },
  signups: {
    state: 'ok',
    days: [
      { day: '2026-11-30', source: 'x', signups: 1 },
      { day: '2026-11-30', source: 'direct', signups: 2 },
    ],
  },
  search: {
    state: 'ok',
    site: 'sc-domain:example.com',
    days: [
      { day: '2026-12-01', clicks: 1, impressions: 10, position: 9.84 },
      { day: '2026-12-10', clicks: 0, impressions: 7, position: 27.7 },
    ],
  },
}

describe.skipIf(!url)('the overview of a project', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let deps: OverviewDeps

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Built', siteUrl: `https://overview-built-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    const published = (channel: string, publishedAt: string) => ({
      projectId,
      agent: 'writer',
      channel,
      title: `${channel} item`,
      body: 'b',
      status: 'published',
      publishedAt: at(publishedAt),
      createdAt: at(publishedAt),
    })
    await db.insert(schema.drafts).values([
      published('blog', '2026-11-30T09:00:00Z'),
      published('blog', '2026-11-30T23:30:00Z'),
      published('x', '2026-11-30T12:00:00Z'),
      published('x', '2026-11-11T12:00:00Z'), // in the week of 2026-11-09, before the days
      published('linkedin', '2026-12-12T08:00:00Z'), // today
      {
        ...published('x', '2026-12-11T08:00:00Z'),
        status: 'draft',
        publishedAt: null,
        createdAt: at('2026-12-11T08:00:00Z'),
      },
    ])
  })

  beforeEach(() => {
    forgetOverviewCache()
    const answer = (engine: string, askedAt: string, domainCited: boolean, error?: string) => ({
      engine,
      askedAt: at(askedAt),
      domainCited,
      error: error ?? null,
    })
    deps = {
      db,
      now: () => NOW,
      daily: vi.fn(async () => daily),
      google: async () => ({
        state: 'connected',
        connectPath: '/api/connect/google',
        permissions: { searchConsole: true, analytics: true, ads: true },
      }),
      chatgptConnected: () => true,
      social: () => [],
      geo: async () => [
        {
          id: 'p1',
          prompt: 'best place to host an agent',
          enabled: true,
          answers: [
            answer('chatgpt', '2026-12-10T08:00:00Z', false),
            answer('chatgpt', '2026-12-03T08:00:00Z', true), // older, replaced
            answer('gemini', '2026-12-10T08:00:00Z', false),
          ],
        },
        {
          id: 'p2',
          prompt: 'deploy a typescript agent',
          enabled: true,
          answers: [
            answer('gemini', '2026-12-10T08:00:00Z', true),
            answer('chatgpt', '2026-12-10T08:00:00Z', true, 'quota'), // failed: unknown
          ],
        },
        { id: 'p3', prompt: 'switched off', enabled: false, answers: [] },
      ],
    }
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('charts the 28 complete days before today, one value per day', async () => {
    const overview = await buildOverview(projectId, deps)
    expect(overview.days).toHaveLength(28)
    expect([overview.days[0], overview.days.at(-1)]).toEqual(['2026-11-14', '2026-12-11'])
    expect(deps.daily).toHaveBeenCalledWith(projectId, { from: '2026-11-14', to: '2026-12-11' })
    if (overview.visits.state !== 'ok' || overview.signups.state !== 'ok') throw new Error('ok')
    expect(overview.visits.value.daily).toHaveLength(28)
    expect(overview.visits.value.daily[16]).toBe(430) // 2026-11-30
    expect(overview.visits.value.daily.reduce((a, b) => a + b, 0)).toBe(430 + 70 + 70)
    expect(overview.signups.value.daily[16]).toBe(3)
  })

  it('leaves the days Search Console has not reported yet unknown', async () => {
    const overview = await buildOverview(projectId, deps)
    if (overview.search.state !== 'ok') throw new Error('search should be ok')
    const { impressions, position } = overview.search.value
    expect(impressions[17]).toBe(10) // 2026-12-01
    expect(impressions[18]).toBe(0)
    expect(impressions.at(-1)).toBeNull() // 2026-12-11
    expect(position[17]).toBe(9.8)
    expect(position[18]).toBeNull()
  })

  it('compares the last 7 complete days with the 7 before them', async () => {
    const { diagnosis } = await buildOverview(projectId, deps)
    expect(diagnosis.areas.visits).toEqual({
      status: 'bad',
      code: 'falling',
      recent: 70,
      previous: 500,
      change: -0.86,
    })
    expect(diagnosis.areas.signups).toMatchObject({ code: 'stalled', recent: 0, total: 3 })
  })

  it('marks the days something went out and counts every week by channel', async () => {
    const { published, diagnosis } = await buildOverview(projectId, deps)
    expect(published.days).toEqual([
      {
        day: '2026-11-30',
        channels: [
          { channel: 'blog', count: 2 },
          { channel: 'x', count: 1 },
        ],
      },
    ])
    expect(published.weeks).toEqual([
      { week: '2026-11-09', channels: [{ channel: 'x', count: 1 }] },
      { week: '2026-11-16', channels: [] },
      { week: '2026-11-23', channels: [] },
      {
        week: '2026-11-30',
        channels: [
          { channel: 'blog', count: 2 },
          { channel: 'x', count: 1 },
        ],
      },
      { week: '2026-12-07', channels: [] },
    ])
    expect(diagnosis.actions).toContainEqual({ kind: 'publish', to: '/calendar', previous: 3 })
  })

  it('lays the latest answer of each assistant to each enabled prompt on a grid', async () => {
    const { geo, diagnosis } = await buildOverview(projectId, deps)
    expect(geo).toEqual({
      state: 'ok',
      value: {
        engines: ['chatgpt', 'gemini'],
        askedAt: '2026-12-10T08:00:00.000Z',
        prompts: [
          { id: 'p1', prompt: 'best place to host an agent', cited: [false, false] },
          { id: 'p2', prompt: 'deploy a typescript agent', cited: [null, true] },
        ],
      },
    })
    expect(diagnosis.areas.ai).toMatchObject({ status: 'good', cited: 1, asked: 3 })
  })

  it('says the site health is unknown before the first audit', async () => {
    const overview = await buildOverview(projectId, deps)
    expect(overview.audit).toEqual({ state: 'missing', reason: 'no_audit' })
    expect(overview.diagnosis.areas.site.status).toBe('unknown')
  })

  it('keeps the reason of a source that is missing', async () => {
    deps.daily = async () => ({
      ...daily,
      visits: { state: 'missing', reason: 'not_configured' },
      search: { state: 'failed', error: 'Search Console 500' },
    })
    const overview = await buildOverview(projectId, deps)
    expect(overview.visits).toEqual({ state: 'missing', reason: 'not_configured' })
    expect(overview.search).toEqual({ state: 'missing', reason: 'Search Console 500' })
  })

  it('asks the outside sources once for repeated refreshes within a few minutes', async () => {
    await buildOverview(projectId, deps)
    await buildOverview(projectId, deps)
    expect(deps.daily).toHaveBeenCalledOnce()
  })

  it('asks the outside sources again after a failed answer', async () => {
    deps.daily = vi.fn().mockRejectedValueOnce(new Error('Cloudflare 502')).mockResolvedValue(daily)
    await expect(buildOverview(projectId, deps)).rejects.toThrow('Cloudflare 502')
    await buildOverview(projectId, deps)
    expect(deps.daily).toHaveBeenCalledTimes(2)
  })
})
