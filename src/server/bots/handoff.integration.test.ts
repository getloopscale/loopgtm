import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { listMessages, type BotRun } from './conversation'
import { handOff, HandOffError, MAX_HANDOFFS } from './handoff'
import { runHandOff } from './handoff-run'
import { listBots, updateBot } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('hand-offs between bots in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Hand-offs', siteUrl: `https://handoff-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    await listBots(db, projectId)
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('queues the task for the teammate with the hand-off count one higher', async () => {
    const enqueue = vi.fn()
    await handOff(
      db,
      { projectId, from: 'scout', to: 'quill', task: 'Draft an X post on story 1', depth: 0 },
      enqueue,
    )
    expect(enqueue).toHaveBeenCalledWith({
      projectId,
      from: 'scout',
      to: 'quill',
      task: 'Draft an X post on story 1',
      depth: 1,
    })
  })

  it('refuses a hand-off to itself, to an unknown bot and to a bot that is off', async () => {
    const enqueue = vi.fn()
    const base = { projectId, from: 'scout', task: 'Do it', depth: 0 }
    await expect(handOff(db, { ...base, to: 'scout' }, enqueue)).rejects.toThrow(HandOffError)
    await expect(handOff(db, { ...base, to: 'ghost' }, enqueue)).rejects.toThrow(/no bot/)
    await updateBot(db, projectId, 'pixel', { enabled: false })
    await expect(handOff(db, { ...base, to: 'pixel' }, enqueue)).rejects.toThrow(/turned off/)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it(`stops a chain after ${MAX_HANDOFFS} hand-offs`, async () => {
    const enqueue = vi.fn()
    await expect(
      handOff(
        db,
        { projectId, from: 'quill', to: 'gauge', task: 'Again', depth: MAX_HANDOFFS },
        enqueue,
      ),
    ).rejects.toThrow(/at most 3/)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('runs the task as a message from the teammate, in its own conversation', async () => {
    const run: BotRun = vi.fn(async ({ message, depth }) => `Done: ${message} (depth ${depth})`)
    await runHandOff(
      db,
      { projectId, from: 'scout', to: 'compass', task: 'Check the persona', depth: 1 },
      { run },
    )
    const messages = await listMessages(db, projectId, 'compass')
    expect(messages.map((m) => [m.role, m.channel, m.fromHandle, m.text])).toEqual([
      ['owner', 'handoff', 'scout', 'Check the persona'],
      ['bot', 'handoff', null, 'Done: Check the persona (depth 1)'],
    ])
  })
})
