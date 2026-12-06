import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { PRESET_BOTS } from './presets'
import {
  askBot,
  askBotForReply,
  BotNotFoundError,
  botOfMessage,
  listMessages,
  notePlatformMessage,
  type BotRun,
} from './conversation'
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

describe.skipIf(!url)('talking to a bot', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'Talk', siteUrl: `https://talk-${Date.now()}.example/` })
      .returning()
    projectId = row!.id
  })

  afterAll(async () => {
    await pool.end()
  })

  it('keeps the question and the answer in the bot conversation, in order', async () => {
    const reply = await askBot(db, projectId, 'scout', 'What is new?', {
      channel: 'app',
      run: async ({ bot, message }) => `${bot.name} heard: ${message}`,
    })
    expect(reply).toBe('Scout heard: What is new?')
    const messages = await listMessages(db, projectId, 'scout')
    expect(messages.map((m) => [m.role, m.text])).toEqual([
      ['owner', 'What is new?'],
      ['bot', 'Scout heard: What is new?'],
    ])
  })

  it("keeps a group's thread apart from the owner's conversation and from other groups", async () => {
    await askBot(db, projectId, 'compass', 'Owner question', {
      channel: 'app',
      run: async () => 'Owner answer',
    })
    await askBot(db, projectId, 'compass', 'Group A question', {
      channel: 'group',
      chat: { key: 'telegram:-100:7', author: 'Ana' },
      run: async () => 'Group A answer',
    })
    let seen: Parameters<BotRun>[0] | null = null
    await askBot(db, projectId, 'compass', 'Group A follow-up', {
      channel: 'group',
      chat: { key: 'telegram:-100:7', author: 'Bruno' },
      run: async (input) => {
        seen = input
        return 'ok'
      },
    })
    expect(seen!.history.map((m) => [m.author, m.text])).toEqual([
      ['Ana', 'Group A question'],
      [null, 'Group A answer'],
    ])
    expect(seen!.author).toBe('Bruno')

    let other: Parameters<BotRun>[0] | null = null
    await askBot(db, projectId, 'compass', 'Topic 8 question', {
      channel: 'group',
      chat: { key: 'telegram:-100:8', author: 'Ana' },
      run: async (input) => {
        other = input
        return 'ok'
      },
    })
    expect(other!.history).toEqual([])

    const shown = await listMessages(db, projectId, 'compass')
    expect(shown.map((m) => m.text)).toEqual(['Owner question', 'Owner answer'])
  })

  it('finds the bot whose answer a group message replies to', async () => {
    const { replyId } = await askBotForReply(db, projectId, 'pixel', 'Make an image', {
      channel: 'group',
      chat: { key: 'telegram:-200', author: 'Ana' },
      run: async () => 'Here it is',
    })
    await notePlatformMessage(db, replyId, '501')
    expect(await botOfMessage(db, projectId, 'telegram:-200', '501')).toBe('pixel')
    expect(await botOfMessage(db, projectId, 'telegram:-200', '502')).toBeNull()
    expect(await botOfMessage(db, projectId, 'telegram:-201', '501')).toBeNull()
  })

  it('gives the bot its teammates and the conversation so far, from every channel', async () => {
    await askBot(db, projectId, 'quill', 'Draft a post on the launch', {
      channel: 'app',
      run: async () => 'Here is the draft.',
    })
    let seen: Parameters<BotRun>[0] | null = null
    await askBot(db, projectId, 'quill', 'Make it shorter', {
      channel: 'telegram',
      run: async (input) => {
        seen = input
        return 'ok'
      },
    })
    expect(seen!.teammates).toContain('scout')
    expect(seen!.history.map((m) => [m.role, m.channel, m.text])).toEqual([
      ['owner', 'app', 'Draft a post on the launch'],
      ['bot', 'app', 'Here is the draft.'],
    ])
    expect(seen!.message).toBe('Make it shorter')
  })

  it('refuses a bot that is turned off, without running it', async () => {
    await listBots(db, projectId)
    await updateBot(db, projectId, 'pixel', { enabled: false })
    let ran = false
    await expect(
      askBot(db, projectId, 'pixel', 'hi', {
        channel: 'app',
        run: async () => {
          ran = true
          return 'x'
        },
      }),
    ).rejects.toThrow(/turned off/)
    expect(ran).toBe(false)
  })

  it('keeps the question when the bot fails, and lets the failure through', async () => {
    await expect(
      askBot(db, projectId, 'gauge', 'numbers?', {
        channel: 'app',
        run: async () => {
          throw new Error('model unavailable')
        },
      }),
    ).rejects.toThrow('model unavailable')
    const messages = await listMessages(db, projectId, 'gauge')
    expect(messages.map((m) => m.text)).toEqual(['numbers?'])
  })

  it('says there is no such bot for an unknown handle', async () => {
    await expect(
      askBot(db, projectId, 'nobody', 'hi', { channel: 'app', run: async () => 'x' }),
    ).rejects.toThrow(BotNotFoundError)
  })
})
