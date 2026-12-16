import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { TrendBrief } from '../../shared/trend-brief'
import type { Database } from '../db'
import * as schema from '../db/schema'

import { latestTrendBrief, runTrendCheck, TrendCheckError } from './brief'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-16T12:00:00Z')

const STORIES = [
  { title: 'Agents built their own bureaucracy', url: 'https://hn.example/a', sources: ['hn'] },
  { title: 'Swarm of agents makes a game', url: 'https://reddit.example/b', sources: ['reddit'] },
]
const X_ANSWER = {
  answer:
    'The post https://x.com/someone/status/1 (22K likes) joked that agents built a bureaucracy.',
  citations: ['https://x.com/someone/status/1'],
}

const brief = (evidence: string[]): TrendBrief => ({
  trends: [
    {
      name: 'Agents with a life of their own',
      spreading: 'Jokes about agent teams holding meetings and approvals without people.',
      evidence: evidence.map((u) => ({ url: u, signal: 'top story of the week' })),
      vocabulary: ['their own bureaucracy'],
      fit: 'The bots hold a weekly meeting before the founder approves.',
    },
  ],
  saturated: ['"I just approve"'],
  skepticism: ['Agents that run all night and ship nothing'],
})

describe.skipIf(!url)('the trend check in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Trends', siteUrl: `https://trends-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    await db.insert(schema.documents).values({
      projectId,
      kind: 'product',
      state: 'ready',
      content: 'A team of AI marketing bots that plan the week and wait for approval.',
    })
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('writes the brief from the week news and X, and keeps it for a week', async () => {
    const xSearch = vi.fn(async (_question: string) => X_ANSWER)
    let message = ''
    const row = await runTrendCheck(db, projectId, {
      now,
      news: async () => STORIES,
      xSearch,
      write: async (prompt) => {
        message = prompt.message
        return brief(['https://hn.example/a', 'https://x.com/someone/status/1'])
      },
    })

    expect(xSearch.mock.calls[0]![0]).toContain('A team of AI marketing bots')
    expect(message).toContain('https://hn.example/a')
    expect(message).toContain('22K likes')
    expect(row.brief.trends[0]!.evidence).toHaveLength(2)
    expect((await latestTrendBrief(db, projectId, now))?.id).toBe(row.id)
    expect(await latestTrendBrief(db, projectId, new Date('2026-12-24T12:00:00Z'))).toBeNull()
  })

  it('drops a link no signal holds, and refuses a brief left without a trend', async () => {
    await expect(
      runTrendCheck(db, projectId, {
        now,
        news: async () => STORIES,
        xSearch: null,
        write: async () => brief(['https://hn.example/a', 'https://invented.example/viral']),
      }),
    ).rejects.toThrow(TrendCheckError)
  })

  it('still writes the brief from the news when X search fails, and says why X is missing', async () => {
    let message = ''
    await runTrendCheck(db, projectId, {
      now,
      news: async () => STORIES,
      xSearch: async () => {
        throw new Error('X search reached its month cap')
      },
      write: async (prompt) => {
        message = prompt.message
        return brief(['https://hn.example/a', 'https://reddit.example/b'])
      },
    })

    expect(message).toContain(
      'X search failed, so this brief has no X signal: X search reached its month cap',
    )
  })
})
