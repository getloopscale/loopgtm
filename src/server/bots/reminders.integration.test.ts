import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { PooledDatabase } from '../db'
import * as schema from '../db/schema'
import type { BotRun } from './conversation'
import { runReminder } from './reminders'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('a reminder when its time comes', () => {
  let pool: pg.Pool
  let db: PooledDatabase
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Reminders', siteUrl: `https://reminders-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('has the bot follow it up in the conversation it was set in, and sends that there', async () => {
    const chatKey = `telegram:-1001${Date.now() % 1000}:32`
    const asked: { message: string; channel: string }[] = []
    const run: BotRun = async (input) => {
      asked.push({ message: input.message, channel: input.channel })
      return 'The launch post brought 3 signups.'
    }
    const sent: { platform: string; text: string; channel: unknown; key: string }[] = []
    const outbox = {
      send: async (
        req: { platform: string; text: string; channel: unknown },
        o: { key: string },
      ) => {
        sent.push({ ...req, key: o.key })
        return { jobId: o.key }
      },
    }
    await runReminder(
      db,
      {
        projectId,
        handle: 'gauge',
        channel: 'group',
        chatKey,
        about: 'Check whether the launch post got signups.',
        setAt: '2026-12-09T12:00:00.000Z',
      },
      { run, outbox, ownerChatId: null },
    )
    expect(asked[0]!.message).toContain('Check whether the launch post got signups.')
    expect(asked[0]!.channel).toBe('group')
    const thread = await db
      .select({ text: schema.botMessages.text })
      .from(schema.botMessages)
      .where(eq(schema.botMessages.chatKey, chatKey))
    expect(thread.map((m) => m.text)).toContain('The launch post brought 3 signups.')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      platform: 'telegram',
      channel: { type: 'thread', topicId: '32' },
    })
    expect(sent[0]!.text).toContain('The launch post brought 3 signups.')
    expect(sent[0]!.key).toContain('2026-12-09T12:00:00.000Z')
  })

  it('stays in the app when it was set in the app', async () => {
    const sent: unknown[] = []
    const outbox = {
      send: async (req: unknown) => {
        sent.push(req)
        return { jobId: 'x' }
      },
    }
    await runReminder(
      db,
      {
        projectId,
        handle: 'scout',
        channel: 'app',
        chatKey: null,
        about: 'Read the news again.',
        setAt: '2026-12-09T12:00:00.000Z',
      },
      { run: async () => 'Two new stories.', outbox, ownerChatId: 777 },
    )
    expect(sent).toEqual([])
  })
})
