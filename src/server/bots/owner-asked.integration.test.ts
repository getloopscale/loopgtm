import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { NO_MEMORY } from '../memory/bot-memory'
import { askBot, type AskOptions, type BotRun } from './conversation'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('whether the owner asked, as a bot turn is told', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Owner asked', siteUrl: `https://owner-asked-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  async function ownerAsked(opts: Omit<AskOptions, 'run' | 'memory'>) {
    let asked: boolean | undefined
    const run: BotRun = async (input) => {
      asked = input.ownerAsked
      return 'Ok.'
    }
    await askBot(db, projectId, 'gauge', 'How did the week go?', {
      ...opts,
      run,
      memory: NO_MEMORY,
    })
    return asked
  }

  it("is true in the owner's own chat", async () => {
    expect(await ownerAsked({ channel: 'app' })).toBe(true)
  })

  it('is true for the owner in a group', async () => {
    const chat = { key: `slack:T1:C${Date.now()}`, author: 'Paulo', fromOwner: true }
    expect(await ownerAsked({ channel: 'group', chat })).toBe(true)
  })

  it('is false for someone else in a group', async () => {
    const chat = { key: `slack:T1:D${Date.now()}`, author: 'Ana' }
    expect(await ownerAsked({ channel: 'group', chat })).toBe(false)
  })

  it('is false for a routine', async () => {
    expect(await ownerAsked({ channel: 'routine', thread: 'routine:r1' })).toBe(false)
  })
})
