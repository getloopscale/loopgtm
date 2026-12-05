import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { PRESET_BOTS } from './presets'
import { BotError, listBots, updateBot } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('bots in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let a: string
  let b: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const rows = await db
      .insert(schema.projects)
      .values([
        { name: 'Bots A', siteUrl: `https://bots-a-${Date.now()}.example/` },
        { name: 'Bots B', siteUrl: `https://bots-b-${Date.now()}.example/` },
      ])
      .returning()
    a = rows[0]!.id
    b = rows[1]!.id
  })

  afterAll(async () => {
    await pool.end()
  })

  it('gives a new project the preset team, once', async () => {
    const first = await listBots(db, a)
    const second = await listBots(db, a)
    expect(first.map((bot) => bot.handle).sort()).toEqual(PRESET_BOTS.map((p) => p.handle).sort())
    expect(second).toHaveLength(first.length)
    expect(first.every((bot) => bot.preset && bot.enabled)).toBe(true)
  })

  it('keeps an edited voice when the team is listed again', async () => {
    await listBots(db, a)
    const edited = await updateBot(db, a, 'quill', {
      voice: 'Dry, short sentences, no exclamation marks.',
      instructions: 'Write for developers who ship agents.',
    })
    expect(edited?.voice).toBe('Dry, short sentences, no exclamation marks.')
    const again = (await listBots(db, a)).find((bot) => bot.handle === 'quill')
    expect(again?.voice).toBe('Dry, short sentences, no exclamation marks.')
    expect(again?.instructions).toBe('Write for developers who ship agents.')
  })

  it('refuses a tool the bots do not have', async () => {
    await listBots(db, a)
    await expect(updateBot(db, a, 'scout', { tools: ['post_to_x'] })).rejects.toThrow(BotError)
    await expect(updateBot(db, a, 'scout', { tools: ['post_to_x'] })).rejects.toThrow(/post_to_x/)
  })

  it('refuses a blank name', async () => {
    await listBots(db, a)
    await expect(updateBot(db, a, 'scout', { name: '   ' })).rejects.toThrow(BotError)
  })

  it('returns null for a handle the project does not have', async () => {
    expect(await updateBot(db, a, 'nobody', { voice: 'x' })).toBeNull()
  })

  it('keeps each project its own team', async () => {
    await listBots(db, a)
    await listBots(db, b)
    await updateBot(db, a, 'gauge', { name: 'Gauge A' })
    const inB = (await listBots(db, b)).find((bot) => bot.handle === 'gauge')
    expect(inB?.name).toBe('Gauge')
  })
})
