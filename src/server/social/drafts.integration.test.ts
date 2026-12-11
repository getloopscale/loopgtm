import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { queueXPost, runSocialDrafts, XPostError } from './drafts'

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
    expect(await runSocialDrafts(project, 'linkedin', ctx(), { generate })).toBe(
      'Queued 1 LinkedIn post for approval.',
    )
    const cards = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(cards.map((c) => [c.agent, c.channel, c.status, c.body])).toEqual([
      ['linkedin', 'linkedin', 'draft', 'Agentes precisam de um lugar para rodar.'],
    ])
    expect(generate.mock.calls[0]![0].system).toContain('Brazilian Portuguese')
  })

  it('draws the slides of a carousel and attaches them to the card in order', async () => {
    const slides = [1, 2, 3].map((n) => ({ heading: `Passo ${n}`, body: `Faça a coisa ${n}.` }))
    const generate = vi.fn(async () => [{ posts: ['Um carrossel.'], slides, rationale: 'r' }])
    await runSocialDrafts(project, 'linkedin', ctx(), {
      generate,
      storage: mkdtempSync(join(tmpdir(), 'slides-')),
    })
    const [card] = await db
      .select()
      .from(schema.drafts)
      .where(eq(schema.drafts.body, 'Um carrossel.'))
    expect(card!.media.map((m) => m.alt)).toEqual([
      'Passo 1. Faça a coisa 1.',
      'Passo 2. Faça a coisa 2.',
      'Passo 3. Faça a coisa 3.',
    ])
    const ids = card!.media.map((m) => m.url.replace('/api/images/', ''))
    const saved = await db.select().from(schema.images).where(inArray(schema.images.id, ids))
    expect(saved.map((i) => [i.projectId, i.width, i.height])).toEqual(
      ids.map(() => [project, 1080, 1080]),
    )
  })

  it('shows the agent its recent posts on the channel', async () => {
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
      { posts: ['Outro post.'], rationale: 'r' },
    ])
    await runSocialDrafts(project, 'linkedin', ctx(), { generate })
    expect(generate.mock.calls[0]![0].message).toContain('Agentes precisam de um lugar para rodar.')
  })

  it('refuses to write without a content strategy', async () => {
    await expect(runSocialDrafts(bare, 'x', ctx(), { generate: vi.fn() })).rejects.toThrow(
      'content strategy is not written yet',
    )
  })

  it('queues the X post a bot wrote, under the bot, for the owner to approve', async () => {
    const card = await queueXPost(db, {
      projectId: project,
      agent: 'talon',
      posts: ['We cut deploys to 40 seconds.', 'https://social.example/notes'],
      rationale: 'Monday plan: deploy speed',
    })
    const [row] = await db.select().from(schema.drafts).where(eq(schema.drafts.id, card.id))
    expect(row).toMatchObject({
      agent: 'talon',
      channel: 'x',
      status: 'draft',
      body: 'We cut deploys to 40 seconds.\n\n---\n\nhttps://social.example/notes',
      payload: { thread: ['We cut deploys to 40 seconds.', 'https://social.example/notes'] },
    })
  })

  it('refuses an X post that breaks the rules, and queues nothing', async () => {
    const before = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, bare))
    await expect(
      queueXPost(db, { projectId: bare, agent: 'talon', posts: ['Hi #a #b'], rationale: 'r' }),
    ).rejects.toThrow(XPostError)
    const after = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, bare))
    expect(after).toHaveLength(before.length)
  })
})
