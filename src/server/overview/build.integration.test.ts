import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnalyticsView } from '../../shared/panel'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { buildOverview, forgetOverviewCache, type OverviewDeps } from './build'

const url = process.env.DATABASE_URL
const NOW = new Date('2026-12-07T12:00:00Z') // a Monday: the last full week began 2026-11-30

const analytics: AnalyticsView = {
  from: '2026-10-06',
  cloudflare: {
    state: 'ok',
    signupsConnected: true,
    weeks: [
      {
        week: '2026-11-23',
        visits: 300,
        pageViews: 500,
        signups: 5,
        bySource: {},
        conversion: null,
      },
      {
        week: '2026-11-30',
        visits: 412,
        pageViews: 700,
        signups: 7,
        bySource: {},
        conversion: null,
      },
      { week: '2026-12-07', visits: 20, pageViews: 30, signups: 0, bySource: {}, conversion: null },
    ],
  },
  searchConsole: { state: 'not_connected' },
  published: [],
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
    await db.insert(schema.drafts).values({
      projectId,
      agent: 'writer',
      channel: 'blog',
      title: 'Agent hosting',
      body: 'b',
      status: 'draft',
      createdAt: new Date('2026-12-07T10:00:00Z'),
      scheduledFor: new Date('2026-12-08T09:00:00Z'),
    })
  })

  beforeEach(() => {
    forgetOverviewCache()
    deps = {
      db,
      now: () => NOW,
      analytics: vi.fn(async () => analytics),
      google: async () => ({
        state: 'connected',
        connectPath: '/api/connect/google',
        permissions: { searchConsole: true, analytics: true, ads: true },
      }),
      chatgptConnected: () => true,
      social: () => [],
      ranks: async () => [
        {
          days: [
            { day: '2026-11-29', position: 12 },
            { day: '2026-12-06', position: 8 },
          ],
        },
      ],
      geo: async () => [
        { answers: [{ engine: 'chatgpt', askedAt: NOW, domainCited: true, error: null }] },
      ],
    }
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('answers every block from the database and the outside sources', async () => {
    const overview = await buildOverview(projectId, deps)
    expect(overview.week).toBe('2026-11-30')
    expect(overview.needs).toEqual([{ kind: 'cards', count: 1 }])
    expect(overview.activity.map((a) => [a.source, a.subject])).toEqual([
      ['draft', 'Agent hosting'],
    ])
    expect(overview.traffic).toEqual({
      state: 'ok',
      value: {
        visits: { current: 412, previous: 300, series: [300, 412] },
        signups: { current: 7, previous: 5, series: [5, 7] },
      },
    })
    expect(overview.search).toEqual({ state: 'missing', reason: 'not_connected' })
    expect(overview.upcoming.map((u) => [u.title, u.status])).toEqual([['Agent hosting', 'draft']])
    expect(overview.audit).toBeNull()
    expect(overview.keywords).toEqual({ tracked: 1, up: 1, down: 0 })
    expect(overview.geo).toEqual([{ engine: 'chatgpt', cited: 1, asked: 1 }])
  })

  it('asks the analytics once for repeated refreshes within a few minutes', async () => {
    await buildOverview(projectId, deps)
    await buildOverview(projectId, deps)
    expect(deps.analytics).toHaveBeenCalledOnce()
  })

  it('asks the analytics again after a failed answer', async () => {
    deps.analytics = vi
      .fn()
      .mockRejectedValueOnce(new Error('Cloudflare 502'))
      .mockResolvedValue(analytics)
    await expect(buildOverview(projectId, deps)).rejects.toThrow('Cloudflare 502')
    await buildOverview(projectId, deps)
    expect(deps.analytics).toHaveBeenCalledTimes(2)
  })
})
