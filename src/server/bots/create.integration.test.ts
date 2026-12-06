import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { designBot, type BotDesign } from './design'
import { BotError, createBot, deleteBot, listBots, MAX_BOTS, type NewBot } from './store'

const url = process.env.DATABASE_URL

const sage: NewBot = {
  handle: 'sage',
  name: 'Sage',
  stage: 'content',
  role: 'Answers developer questions on Reddit',
  voice: 'Patient and exact.',
  instructions: 'Draft Reddit replies that answer the question first.',
  tools: ['list_projects', 'read_document', 'start_task'],
  tasks: ['reddit-replies'],
}

describe.skipIf(!url)('bots the owner creates, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'New bots', siteUrl: `https://new-bots-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('adds a bot to the team, after the preset ones', async () => {
    const bot = await createBot(db, projectId, sage)
    expect(bot).toMatchObject({ handle: 'sage', preset: false, enabled: true })
    const team = await listBots(db, projectId)
    expect(team.at(-1)?.handle).toBe('sage')
  })

  it('refuses a handle the team already has, a tool or task that does not exist, and a blank voice', async () => {
    await expect(createBot(db, projectId, { ...sage, handle: 'scout' })).rejects.toThrow(/already/)
    await expect(
      createBot(db, projectId, { ...sage, handle: 'sage2', tools: ['post_to_x'] }),
    ).rejects.toThrow(BotError)
    await expect(
      createBot(db, projectId, { ...sage, handle: 'sage3', tasks: ['publish'] }),
    ).rejects.toThrow(/no task/)
    await expect(
      createBot(db, projectId, { ...sage, handle: 'sage4', voice: ' ' }),
    ).rejects.toThrow(/blank/)
    await expect(createBot(db, projectId, { ...sage, handle: 'Bad Handle' })).rejects.toThrow(
      /handle/,
    )
  })

  it('gives start_task to a bot with tasks and takes it from a bot without', async () => {
    const tasks = await createBot(db, projectId, {
      ...sage,
      handle: 'tasker',
      tools: ['list_projects'],
    })
    expect(tasks.tools).toContain('start_task')
    const none = await createBot(db, projectId, { ...sage, handle: 'reader', tasks: [] })
    expect(none.tools).not.toContain('start_task')
  })

  it(`keeps a team at ${MAX_BOTS} bots`, async () => {
    const team = await listBots(db, projectId)
    for (let i = team.length; i < MAX_BOTS; i++) {
      await createBot(db, projectId, { ...sage, handle: `extra${i}` })
    }
    await expect(createBot(db, projectId, { ...sage, handle: 'onetoomany' })).rejects.toThrow(
      /at most/,
    )
  })

  it('deletes a bot the owner created, and refuses to delete a preset one', async () => {
    expect(await deleteBot(db, projectId, 'reader')).toBe(true)
    expect((await listBots(db, projectId)).map((b) => b.handle)).not.toContain('reader')
    await expect(deleteBot(db, projectId, 'scout')).rejects.toThrow(/turn it off/)
    expect(await deleteBot(db, projectId, 'ghost')).toBe(false)
  })

  it('designs a bot from a description and saves what the model proposed', async () => {
    const [other] = await db
      .insert(schema.projects)
      .values({ name: 'Design', siteUrl: `https://design-${Date.now()}.example/` })
      .returning()
    const design: BotDesign = {
      handle: 'echo',
      name: 'Echo',
      stage: 'content',
      role: sage.role,
      voice: sage.voice,
      instructions: sage.instructions,
      tools: ['list_projects', 'read_document'],
      tasks: ['reddit-replies'],
    }
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => design)
    const bot = await designBot(db, other!.id, 'Someone who answers questions on Reddit', {
      generate,
    })
    expect(bot).toMatchObject({ handle: 'echo', name: 'Echo', preset: false })
    const prompt = generate.mock.calls[0]![0]
    expect(prompt.message).toContain('Someone who answers questions on Reddit')
    expect(prompt.system).toContain('scout')
    expect(prompt.system).toContain('reddit-replies')
    await db.delete(schema.projects).where(eq(schema.projects.id, other!.id))
  })
})
