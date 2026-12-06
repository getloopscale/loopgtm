import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { listMessages, welcomeBot, type BotRun } from './conversation'
import { BotError, createFromTemplate, listBots } from './store'
import { profileTool } from './tools'

const url = process.env.DATABASE_URL

// The profile tool writes through `getDb()`; the test points it at its own pool.
const testDb = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('../db', () => ({ getDb: () => testDb.current }))

describe.skipIf(!url)('a new bot getting to know its owner', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    testDb.current = db
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Interview', siteUrl: `https://interview-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    await listBots(db, projectId)
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('opens the conversation with the bot greeting, and no message from the owner', async () => {
    await createFromTemplate(db, projectId, 'lens', { name: 'Rival Watch' })
    let asked: Parameters<BotRun>[0] | undefined
    const reply = await welcomeBot(db, projectId, 'rival-watch', {
      run: async (input) => ((asked = input), 'Hi, I am Rival Watch. Who should I watch first?'),
    })
    expect(reply).toBe('Hi, I am Rival Watch. Who should I watch first?')
    expect(asked?.channel).toBe('app')
    const messages = await listMessages(db, projectId, 'rival-watch')
    expect(messages.map((m) => [m.role, m.text])).toEqual([
      ['bot', 'Hi, I am Rival Watch. Who should I watch first?'],
    ])
  })

  it('greets only once, so opening the bot again does not start over', async () => {
    await expect(
      welcomeBot(db, projectId, 'rival-watch', { run: async () => 'Hi again' }),
    ).rejects.toThrow(BotError)
    expect(await listMessages(db, projectId, 'rival-watch')).toHaveLength(1)
  })

  it('saves what the owner taught it into its own profile, and nothing else', async () => {
    const before = (await listBots(db, projectId)).find((b) => b.handle === 'rival-watch')
    const answer = await profileTool({ projectId, handle: 'rival-watch' }).handler({
      role: 'Watches Vercel, Render and Railway for the owner',
      instructions: 'Every Monday, read their changelogs and pricing pages.',
    })
    expect(answer).toMatch(/Saved your role, instructions/)
    const bot = (await listBots(db, projectId)).find((b) => b.handle === 'rival-watch')
    expect(bot).toMatchObject({
      role: 'Watches Vercel, Render and Railway for the owner',
      instructions: 'Every Monday, read their changelogs and pricing pages.',
      name: before?.name,
      voice: before?.voice,
      tools: before?.tools,
      tasks: before?.tasks,
    })
  })

  it('tells the bot when there is nothing to save', async () => {
    const update = profileTool({ projectId, handle: 'rival-watch' })
    expect(await update.handler({})).toMatch(/Nothing to change/)
  })
})
