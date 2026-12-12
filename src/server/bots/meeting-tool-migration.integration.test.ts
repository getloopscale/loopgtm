import { readFileSync } from 'node:fs'

import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

const MEETING_TOOL = readFileSync(
  new URL('../../../drizzle/0051_meeting_tool.sql', import.meta.url),
  'utf8',
)

describe.skipIf(!url)('the migration that gives the preset bots call_meeting', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  const addBot = async (handle: string, stage: string, preset: boolean, tools: string[]) =>
    (
      await db
        .insert(schema.bots)
        .values({
          projectId,
          handle,
          name: handle,
          stage,
          role: 'r',
          voice: 'v',
          instructions: 'i',
          tools,
          tasks: [],
          preset,
        })
        .returning()
    )[0]!

  const toolsOf = async (id: string) =>
    (
      await db.select({ tools: schema.bots.tools }).from(schema.bots).where(eq(schema.bots.id, id))
    )[0]!.tools

  const runMigration = async () => {
    for (const statement of MEETING_TOOL.split('--> statement-breakpoint')) {
      await db.execute(sql.raw(statement))
    }
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'meeting tool', siteUrl: `https://bots-${crypto.randomUUID()}.test/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('adds call_meeting to every preset bot once, and to no custom bot', async () => {
    const gauge = await addBot('gauge', 'measurement', true, ['analytics'])
    const relay = await addBot('relay', 'publishing', true, ['pending_cards'])
    const custom = await addBot('helper', 'custom', false, ['analytics'])
    await runMigration()
    await runMigration()
    expect(await toolsOf(gauge.id)).toEqual(['analytics', 'call_meeting'])
    expect(await toolsOf(relay.id)).toEqual(['pending_cards', 'call_meeting'])
    expect(await toolsOf(custom.id)).toEqual(['analytics'])
  })
})
