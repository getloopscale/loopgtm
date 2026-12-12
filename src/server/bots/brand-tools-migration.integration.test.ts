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

const migrationFile = (name: string) =>
  readFileSync(new URL(`../../../drizzle/${name}`, import.meta.url), 'utf8')
const BRAND_TOOLS = migrationFile('0045_pixel_brand_tools.sql')
const SYMBOL_TOOL = migrationFile('0046_pixel_symbol_tool.sql')

describe.skipIf(!url)('the migration that gives the preset visual bot the brand tools', () => {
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

  const runMigration = async (migration = BRAND_TOOLS) => {
    for (const statement of migration.split('--> statement-breakpoint')) {
      await db.execute(sql.raw(statement))
    }
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'brand tools', siteUrl: `https://bots-${crypto.randomUUID()}.test/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('adds read_brand and propose_brand_change to Pixel once, and to no other bot', async () => {
    const pixel = await addBot('pixel', 'visual', true, ['make_video'])
    const quill = await addBot('quill', 'content', true, ['write_article'])
    const custom = await addBot('painter', 'visual', false, ['make_video'])
    await runMigration()
    await runMigration()
    expect(await toolsOf(pixel.id)).toEqual(['make_video', 'read_brand', 'propose_brand_change'])
    expect(await toolsOf(quill.id)).toEqual(['write_article'])
    expect(await toolsOf(custom.id)).toEqual(['make_video'])
  })

  it('adds propose_symbol to Pixel once, and to no other bot', async () => {
    const pixel = await addBot('pixel-two', 'visual', true, ['make_video', 'read_brand'])
    const quill = await addBot('quill-two', 'content', true, ['write_article'])
    const custom = await addBot('painter-two', 'visual', false, ['make_video'])
    await runMigration(SYMBOL_TOOL)
    await runMigration(SYMBOL_TOOL)
    expect(await toolsOf(pixel.id)).toEqual(['make_video', 'read_brand', 'propose_symbol'])
    expect(await toolsOf(quill.id)).toEqual(['write_article'])
    expect(await toolsOf(custom.id)).toEqual(['make_video'])
  })
})
