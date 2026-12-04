import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { runSocialDrafts } from './drafts'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the X and LinkedIn agents in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let bare: string
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const rows = await db
      .insert(schema.projects)
      .values([
        { name: 'Social', siteUrl: `https://social-${Date.now()}.example/`, language: 'pt-BR' },
        { name: 'Bare', siteUrl: `https://bare-${Date.now()}.example/` },
      ])
      .returning()
    project = rows[0]!.id
    bare = rows[1]!.id
    await db.insert(schema.documents).values([
      {
        projectId: project,
        kind: 'content-strategy',
        state: 'ready',
        content: 'Plan: posts on agent hosting.',
      },
      { projectId: project, kind: 'brand-voice', state: 'ready', content: 'Plain words.' },
    ])
  })

  afterAll(async () => {
    for (const id of [project, bare])
      if (id) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('puts the new posts in the queue for approval, in the project language', async () => {
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      { posts: ['Agentes precisam de um lugar para rodar.'], rationale: 'Plan: agent hosting' },
    ])
    const enqueue = vi.fn()
    expect(await runSocialDrafts(project, 'linkedin', ctx(), { generate, enqueue })).toBe(
      'Queued 1 LinkedIn post for approval.',
    )
    const cards = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(cards.map((c) => [c.agent, c.channel, c.status, c.body])).toEqual([
      ['linkedin', 'linkedin', 'draft', 'Agentes precisam de um lugar para rodar.'],
    ])
    expect(enqueue).not.toHaveBeenCalled()
    expect(generate.mock.calls[0]![0].system).toContain('Brazilian Portuguese')
  })

  it('shows the agent its recent posts on the channel', async () => {
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      { posts: ['Outro post.'], rationale: 'r' },
    ])
    await runSocialDrafts(project, 'linkedin', ctx(), { generate, enqueue: vi.fn() })
    expect(generate.mock.calls[0]![0].message).toContain('Agentes precisam de um lugar para rodar.')
  })

  it('refuses to write without a content strategy', async () => {
    await expect(
      runSocialDrafts(bare, 'x', ctx(), { generate: vi.fn(), enqueue: vi.fn() }),
    ).rejects.toThrow('content strategy is not written yet')
  })
})
