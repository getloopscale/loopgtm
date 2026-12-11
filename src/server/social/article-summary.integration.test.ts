import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { queueArticleSummary } from './article-summary'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the X summary of a published blog article, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let article: string
  const site = `https://summary-${Date.now()}.example/`
  const signal = new AbortController().signal
  const generate = vi.fn(async (_prompt: { system: string; message: string }) => [
    { posts: ['We cut deploys to 40 seconds.'], rationale: 'Blog: deploys' },
  ])

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'Summary', siteUrl: site })
      .returning()
    project = row!.id
    await db
      .insert(schema.documents)
      .values([
        { projectId: project, kind: 'content-strategy', state: 'ready', content: 'Plan: deploys.' },
      ])
    const [a] = await db
      .insert(schema.articles)
      .values({
        projectId: project,
        topic: 'deploys',
        state: 'ready',
        slug: 'deploys',
        versions: {
          en: {
            title: 'How we cut deploys',
            description: 'The build.',
            body: 'Cache.',
            coverAlt: 'c',
          },
          'pt-br': { title: 'Deploys', description: 'Build.', body: 'Cache.', coverAlt: 'c' },
        },
      })
      .returning()
    article = a!.id
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it('queues one X thread under the X agent when the team has no X specialist, ending with the article', async () => {
    expect(await queueArticleSummary(db, article, 'x', { signal, generate })).toBe(1)
    const cards = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({
      agent: 'x',
      channel: 'x',
      payload: {
        thread: ['We cut deploys to 40 seconds.', `${site}blog/deploys/`],
        article: `${site}blog/deploys/`,
      },
    })
  })

  it('never queues a second summary of the same article', async () => {
    const write = vi.fn(generate)
    expect(await queueArticleSummary(db, article, 'x', { signal, generate: write })).toBe(0)
    expect(write).not.toHaveBeenCalled()
    const cards = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(cards).toHaveLength(1)
  })

  it("puts the summary under the X specialist's handle when the team has one", async () => {
    await db.delete(schema.drafts).where(eq(schema.drafts.projectId, project))
    await db.insert(schema.bots).values({
      projectId: project,
      handle: 'talon',
      name: 'Talon',
      stage: 'content',
      role: 'X',
      voice: 'Plain.',
      instructions: 'Own X.',
      tools: ['queue_x_post'],
      tasks: [],
    })
    expect(await queueArticleSummary(db, article, 'x', { signal, generate })).toBe(1)
    const [card] = await db.select().from(schema.drafts).where(eq(schema.drafts.projectId, project))
    expect(card!.agent).toBe('talon')
  })

  it('queues one LinkedIn post under the bot that writes LinkedIn posts, ending with the article', async () => {
    await db.insert(schema.bots).values({
      projectId: project,
      handle: 'quill',
      name: 'Quill',
      stage: 'content',
      role: 'LinkedIn',
      voice: 'Plain.',
      instructions: 'Own LinkedIn.',
      tools: ['start_task'],
      tasks: ['linkedin-posts'],
    })
    const write = vi.fn(async () => [
      { posts: ['We cut deploys to 40 seconds.'], rationale: 'Blog: deploys' },
    ])

    expect(await queueArticleSummary(db, article, 'linkedin', { signal, generate: write })).toBe(1)
    expect(await queueArticleSummary(db, article, 'linkedin', { signal, generate: write })).toBe(0)

    const posts = await db
      .select()
      .from(schema.drafts)
      .where(and(eq(schema.drafts.projectId, project), eq(schema.drafts.channel, 'linkedin')))
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({
      agent: 'quill',
      body: `We cut deploys to 40 seconds.\n\n${site}blog/deploys/`,
      payload: { article: `${site}blog/deploys/` },
    })
  })
})
