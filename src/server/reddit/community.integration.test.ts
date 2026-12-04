import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import type { RedditClient, RedditThread } from './client'
import { runCommunity } from './community'

const url = process.env.DATABASE_URL

const thread = (id: string, open = true): RedditThread => ({
  id,
  subreddit: 'devops',
  title: `Where do you host agents? ${id}`,
  text: 'Looking for options',
  url: `https://www.reddit.com/r/devops/comments/${id}/`,
  createdAt: new Date('2026-12-01'),
  comments: 3,
  open,
})

describe.skipIf(!url)('the community agent in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })
  const client: RedditClient = {
    search: vi.fn(async () => [thread('t1'), thread('t2'), thread('locked', false)]),
    rules: vi.fn(async () => ['No self promotion: do not advertise']),
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'LoopScale', siteUrl: `https://community-${Date.now()}.example/` })
      .returning()
    project = row!.id
    await db.insert(schema.documents).values({
      projectId: project,
      kind: 'content-strategy',
      state: 'ready',
      content: 'Plan: help people host agents.',
    })
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it('queues a reply per chosen open thread, with the disclosure and the thread link', async () => {
    const replies = vi.fn(async (_p: unknown, candidates: { id: string; rules: string[] }[]) => {
      expect(candidates.map((c) => c.id)).toEqual(['t1', 't2'])
      expect(candidates[0]!.rules).toEqual(['No self promotion: do not advertise'])
      return [
        {
          threadId: 't1',
          reply: 'Run them as background jobs with a queue.',
          why: 'Direct question',
        },
      ]
    })
    const answer = await runCommunity(project, ctx(), {
      client,
      queries: async () => ['host agents'],
      replies,
      enqueue: vi.fn(),
    })
    expect(answer).toBe('Read 2 Reddit threads and queued 1 reply for approval.')
    const [card] = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(card).toMatchObject({ agent: 'reddit', channel: 'reddit', status: 'draft' })
    expect(card!.body).toBe(
      "Run them as background jobs with a queue.\n\nDisclosure: I'm the founder of LoopScale.",
    )
    expect(card!.payload).toMatchObject({
      threadId: 't1',
      threadUrl: 'https://www.reddit.com/r/devops/comments/t1/',
    })
  })

  it('does not offer a thread it already drafted a reply for', async () => {
    const replies = vi.fn(async (_p: unknown, candidates: { id: string }[]) => {
      expect(candidates.map((c) => c.id)).toEqual(['t2'])
      return []
    })
    await runCommunity(project, ctx(), {
      client,
      queries: async () => ['host agents'],
      replies,
      enqueue: vi.fn(),
    })
    expect(replies).toHaveBeenCalledOnce()
  })
})
