import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { markRead, teamActivity } from './activity'
import { listBots } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('what each bot said last, and what the owner has not read', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let scoutId: string

  const start = Date.now()
  const at = (seconds: number) => new Date(start + seconds * 1000)

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Activity', siteUrl: `https://activity-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    const team = await listBots(db, projectId)
    scoutId = team.find((b) => b.handle === 'scout')!.id
    await db.insert(schema.botMessages).values([
      { botId: scoutId, role: 'owner', channel: 'app', text: 'What is new?', createdAt: at(1) },
      { botId: scoutId, role: 'bot', channel: 'app', text: 'Two stories.', createdAt: at(2) },
      {
        botId: scoutId,
        role: 'bot',
        channel: 'routine',
        text: '**Three** stories.',
        createdAt: at(3),
      },
    ])
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('gives a bot that said nothing no last message and nothing unread', async () => {
    const activity = await teamActivity(db, projectId)
    const quill = (await listBots(db, projectId)).find((b) => b.handle === 'quill')!
    expect(activity.get(quill.id)).toEqual({ lastMessage: null, unread: 0 })
  })

  it('shows the newest message of a bot and counts its replies the owner has not read', async () => {
    const activity = await teamActivity(db, projectId)
    expect(activity.get(scoutId)).toEqual({
      lastMessage: { role: 'bot', text: '**Three** stories.', createdAt: at(3).toISOString() },
      unread: 2,
    })
  })

  it('counts nothing unread once the owner opened the conversation', async () => {
    const read = await markRead(db, projectId, 'scout', at(4))
    const activity = await teamActivity(db, projectId)
    expect(read).toBe(true)
    expect(activity.get(scoutId)?.unread).toBe(0)
  })

  it('reports a handle the project does not have', async () => {
    expect(await markRead(db, projectId, 'nobody')).toBe(false)
  })
})
