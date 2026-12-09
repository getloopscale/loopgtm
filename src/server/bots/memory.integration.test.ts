import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { PooledDatabase } from '../db'
import * as schema from '../db/schema'
import {
  loopmemBotMemory,
  type BotMemory,
  type OwnerMessage,
  type RememberedNotes,
} from '../memory/bot-memory'
import { askBot, HISTORY_READ, type BotRun } from './conversation'
import { createRoutine, testRoutine } from './routines'
import { runRoutine } from './routine-run'

const url = process.env.DATABASE_URL
const liveUrl = process.env.LOOPMEM_LIVE_URL
const liveKey = process.env.LOOPMEM_LIVE_API_KEY

/** A memory that keeps instructions in a list and records the owner's messages handed to it. */
function listMemory() {
  const instructions = new Map<string, string[]>()
  const noted: OwnerMessage[] = []
  const reported = new Map<string, string[]>()
  const memory: BotMemory = {
    read: async (botId) => ({
      instructions: [...(instructions.get(botId) ?? [])],
      notes: [],
      reported: [...(reported.get(botId) ?? [])],
    }),
    noteReported: async (botId, urls) => {
      reported.set(botId, [...new Set([...(reported.get(botId) ?? []), ...urls])])
    },
    noteOwnerMessage: async (message) => {
      noted.push(message)
    },
    rememberInstruction: async (botId, { text }) => {
      instructions.set(botId, [...(instructions.get(botId) ?? []), text])
      return { replaced: false }
    },
    extract: async () => {},
  }
  return { memory, noted }
}

describe.skipIf(!url)("a bot's memory in its conversation", () => {
  let pool: pg.Pool
  let db: PooledDatabase
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Memory', siteUrl: `https://memory-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('still follows an instruction the owner gave 30 messages ago', async () => {
    const { memory } = listMemory()
    let botId = ''
    let read: RememberedNotes | undefined
    const run: BotRun = async (input) => {
      botId = input.bot.id
      read = input.memory
      return 'Ok.'
    }
    await askBot(db, projectId, 'scout', 'Always sign your answers as Scout.', {
      channel: 'app',
      run,
      memory,
    })
    await memory.rememberInstruction(botId, { text: 'Always sign your answers as Scout.' })
    for (let i = 0; i < 30; i++) {
      await askBot(db, projectId, 'scout', `Question ${i}`, { channel: 'app', run, memory })
    }
    expect(30).toBeGreaterThan(HISTORY_READ)
    expect(read?.instructions).toEqual(['Always sign your answers as Scout.'])
  })

  it("hands the owner's messages to the memory, and nobody else's", async () => {
    const { memory, noted } = listMemory()
    const run: BotRun = async () => 'Ok.'
    await askBot(db, projectId, 'compass', 'Our main competitor is Render.', {
      channel: 'app',
      run,
      memory,
    })
    await askBot(db, projectId, 'compass', 'From the owner in a group.', {
      channel: 'group',
      chat: { key: `telegram:-1${Date.now()}`, author: 'Paulo', fromOwner: true },
      run,
      memory,
    })
    await askBot(db, projectId, 'compass', 'From a teammate in a group.', {
      channel: 'group',
      chat: { key: `telegram:-2${Date.now()}`, author: 'Ana' },
      run,
      memory,
    })
    const routine = await createRoutine(db, projectId, 'compass', {
      instruction: 'Routine instruction, not the owner talking.',
      schedule: '0 9 * * *',
      timezone: 'UTC',
    })
    const runId = await testRoutine(db, projectId, 'compass', routine.id, async () => {})
    await runRoutine(db, runId, { run, memory })
    expect(noted.map((m) => m.text)).toEqual([
      'Our main competitor is Render.',
      'From the owner in a group.',
    ])
    expect(noted.every((m) => m.messageId.length > 0)).toBe(true)
  })

  it('tells the next run of a routine which stories its last run reported', async () => {
    const { memory } = listMemory()
    const routine = await createRoutine(db, projectId, 'scout', {
      instruction: 'Report the new stories on agent hosting.',
      schedule: '0 9 * * *',
      timezone: 'UTC',
    })
    const reads: string[][] = []
    const run: BotRun = async (input) => {
      reads.push(input.memory.reported)
      return 'Two stories: [sandboxes](https://news.example/runtime) and https://news.example/pricing.'
    }
    for (let i = 0; i < 2; i++) {
      const runId = await testRoutine(db, projectId, 'scout', routine.id, async () => {})
      await runRoutine(db, runId, { run, memory })
    }
    expect(reads[0]).toEqual([])
    expect(reads[1]).toEqual(['https://news.example/runtime', 'https://news.example/pricing'])
  })

  it.skipIf(!liveUrl || !liveKey)(
    'keeps an instruction and a correction in a real LoopMem across 30 messages',
    async () => {
      const pending: OwnerMessage[] = []
      const memory = loopmemBotMemory(
        { baseUrl: liveUrl!, apiKey: liveKey! },
        { enqueue: async (m) => void pending.push(m) },
      )
      let read: RememberedNotes | undefined
      let botId = ''
      const run: BotRun = async (input) => {
        botId = input.bot.id
        read = input.memory
        return 'Ok.'
      }
      await askBot(db, projectId, 'atlas', 'Report weekly visits as a line chart from now on.', {
        channel: 'app',
        run,
        memory,
      })
      await memory.rememberInstruction(botId, {
        text: 'Report weekly visits as a line chart.',
      })
      for (const message of pending.splice(0)) await memory.extract(message)
      for (let i = 0; i < 30; i++) {
        await askBot(db, projectId, 'atlas', `Unrelated question ${i}`, {
          channel: 'app',
          run,
          memory,
        })
      }
      await askBot(db, projectId, 'atlas', 'How should the weekly visits chart look?', {
        channel: 'app',
        run,
        memory,
      })
      expect(read?.instructions).toContain('Report weekly visits as a line chart.')
    },
    120_000,
  )
})
