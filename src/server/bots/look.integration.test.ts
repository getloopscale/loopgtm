import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { designBot, type BotDesign } from './design'
import { BotError, createFromTemplate, listBots, updateBot } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the face and the starting job the owner picks for a new bot', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Looks', siteUrl: `https://looks-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('adds a suggested teammate with its job, under the name and face the owner picked', async () => {
    const bot = await createFromTemplate(db, projectId, 'lens', {
      name: 'Rival Watch',
      look: { shape: 'gauge', color: 'amber' },
    })
    expect(bot).toMatchObject({
      handle: 'rival-watch',
      name: 'Rival Watch',
      stage: 'research',
      role: 'Watches your competitors and tells you what changed',
      look: { shape: 'gauge', color: 'amber' },
      preset: false,
    })
    expect(bot.tasks).toEqual(['news'])
  })

  it('keeps the suggested name and face when the owner changes neither', async () => {
    const bot = await createFromTemplate(db, projectId, 'tally', {})
    expect(bot).toMatchObject({
      handle: 'tally',
      name: 'Tally',
      look: { shape: 'gauge', color: 'green' },
    })
  })

  it('gives a second bot with a taken name the next free handle', async () => {
    const bot = await createFromTemplate(db, projectId, 'tally', {})
    expect(bot.handle).toBe('tally-2')
  })

  it('refuses a teammate the window does not suggest', async () => {
    await expect(createFromTemplate(db, projectId, 'ghost', {})).rejects.toThrow(BotError)
  })

  it('names a designed bot and gives it the face the owner picked', async () => {
    const design: BotDesign = {
      handle: 'sage',
      name: 'Sage',
      stage: 'content',
      role: 'Answers developer questions on Reddit',
      voice: 'Patient and exact.',
      instructions: 'Draft Reddit replies that answer the question first.',
      tools: ['list_projects', 'read_document'],
      tasks: ['reddit-replies'],
    }
    const generate = vi.fn(async (_prompt: { system: string; message: string }) => design)
    const bot = await designBot(db, projectId, 'Someone who answers questions on Reddit', {
      generate,
      name: 'Helper',
      look: { shape: 'quill', color: 'violet' },
    })
    expect(bot).toMatchObject({
      handle: 'helper',
      name: 'Helper',
      role: design.role,
      look: { shape: 'quill', color: 'violet' },
    })
    expect(generate.mock.calls[0]![0].message).toContain('Helper')
  })

  it('changes the face of a bot, a preset one too', async () => {
    const bot = await updateBot(db, projectId, 'scout', { look: { shape: 'relay', color: 'pink' } })
    expect(bot?.look).toEqual({ shape: 'relay', color: 'pink' })
    const team = await listBots(db, projectId)
    expect(team.find((b) => b.handle === 'scout')?.look).toEqual({ shape: 'relay', color: 'pink' })
  })
})
