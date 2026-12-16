import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { persistOAuthTokens } from 'loopzero-agents/auth'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { postsWithMetrics, readXMetrics } from './metrics'
import { X_STORE, xStoreOf } from './x'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-05T12:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)

describe.skipIf(!url)('reading the metrics of published X posts', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let home: string
  let env: NodeJS.ProcessEnv
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Metrics', siteUrl: `https://metrics-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    const published = (body: string, id: string, at: Date) => ({
      projectId,
      agent: 'x',
      channel: 'x',
      body,
      status: 'published',
      externalUrl: `https://x.com/i/status/${id}`,
      publishedAt: at,
    })
    const rows = await db
      .insert(schema.drafts)
      .values([
        published('Recent post', '100', daysAgo(2)),
        published('Deleted post', '101', daysAgo(3)),
        published('Old post', '102', daysAgo(40)),
        {
          ...published('LinkedIn post', '103', daysAgo(1)),
          channel: 'linkedin',
          agent: 'linkedin',
        },
      ])
      .returning()
    for (const row of rows) ids[row.body] = row.id
    home = mkdtempSync(join(tmpdir(), 'metrics-'))
    env = { LOOPZERO_AUTH_HOME: home, X_CLIENT_ID: 'c', X_CLIENT_SECRET: 's' }
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    rmSync(home, { recursive: true, force: true })
    await pool?.end()
  })

  it('says X is not connected and reads nothing', async () => {
    expect(await readXMetrics(db, { env, now, fetch: async () => Response.json({}) })).toBe(
      'X is not connected, so no metric was read.',
    )
  })

  it('stores the day of each recent X post it finds, with null for a count X did not send', async () => {
    persistOAuthTokens(
      'x',
      { access: 'tok', refresh: 'r', expires: now.getTime() + 3_600_000, accountId: '42' },
      X_STORE,
      env,
    )
    const asked: URL[] = []
    const fetch = async (address: string) => {
      asked.push(new URL(address))
      return Response.json({
        data: [
          {
            id: '100',
            text: 'Recent post',
            public_metrics: {
              impression_count: 900,
              like_count: 12,
              reply_count: 3,
              retweet_count: 2,
              quote_count: 1,
            },
          },
        ],
      })
    }
    expect(await readXMetrics(db, { env, now, fetch })).toBe(
      'Read the metrics of 1 of 2 X posts of the last 30 days; 1 is no longer on the account.',
    )
    expect(asked[0]!.searchParams.get('start_time')).toBe(
      new Date(daysAgo(3).getTime() - 60_000).toISOString(),
    )
    const rows = await db
      .select()
      .from(schema.postMetrics)
      .where(eq(schema.postMetrics.draftId, ids['Recent post']!))
    expect(rows).toEqual([
      expect.objectContaining({
        day: '2026-12-05',
        impressions: 900,
        likes: 12,
        replies: 3,
        reposts: 2,
        quotes: 1,
        bookmarks: null,
      }),
    ])
  })

  it('lists the posts of a project with their latest metrics, most engaging first', async () => {
    const posts = await postsWithMetrics(db, projectId, now)
    expect(posts).toEqual([
      expect.objectContaining({
        body: 'Recent post',
        channel: 'x',
        url: 'https://x.com/i/status/100',
        impressions: 900,
        engagements: 18,
        day: '2026-12-05',
      }),
    ])
  })

  it('reads the posts of an X account connected beside the first one too', async () => {
    persistOAuthTokens(
      'x',
      { access: 'devs', refresh: 'r', expires: now.getTime() + 3_600_000, accountId: '77' },
      xStoreOf('acmedevs'),
      env,
    )
    const asked: string[] = []
    const fetch = async (address: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get('authorization')
      asked.push(`${new URL(address).pathname} ${auth}`)
      const id = address.includes('/users/77/') ? '101' : '100'
      return Response.json({
        data: [{ id, text: 'A post', public_metrics: { impression_count: 5 } }],
      })
    }

    expect(await readXMetrics(db, { env, now, fetch })).toBe(
      'Read the metrics of 2 of 2 X posts of the last 30 days.',
    )
    expect(asked).toEqual(['/2/users/42/tweets Bearer tok', '/2/users/77/tweets Bearer devs'])
    const [row] = await db
      .select()
      .from(schema.postMetrics)
      .where(eq(schema.postMetrics.draftId, ids['Deleted post']!))
    expect(row).toMatchObject({ impressions: 5 })
  })
})
