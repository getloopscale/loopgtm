import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { findGuild, listGuilds, removeGuild, saveGuild, singleLinkedProject } from './guilds'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('linking a Discord server to a project', () => {
  let pool: pg.Pool
  let db: Database
  let first: string
  let second: string
  // Ids no real server has, so parallel runs never meet.
  const guild = `9${Date.now()}`
  const other = `8${Date.now()}`

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const made = await db
      .insert(schema.projects)
      .values([
        { name: 'Discord one', siteUrl: `https://discord-one-${Date.now()}.example/` },
        { name: 'Discord two', siteUrl: `https://discord-two-${Date.now()}.example/` },
      ])
      .returning()
    first = made[0]!.id
    second = made[1]!.id
  })

  afterAll(async () => {
    await db.delete(schema.projects).where(eq(schema.projects.id, first))
    await db.delete(schema.projects).where(eq(schema.projects.id, second))
    await pool.end()
  })

  it('links a server, and moves it to the project that added the bot last', async () => {
    await saveGuild(db, { guildId: guild, projectId: first, name: 'Acme' })
    await saveGuild(db, { guildId: guild, projectId: second, name: 'Acme Inc' })

    expect(await findGuild(db, guild)).toEqual({
      guildId: guild,
      projectId: second,
      name: 'Acme Inc',
    })
    expect(await listGuilds(db, first)).toEqual([])
    expect((await listGuilds(db, second)).map((g) => g.name)).toEqual(['Acme Inc'])
  })

  it('names no project for a direct message while servers of two projects are linked', async () => {
    await saveGuild(db, { guildId: other, projectId: first, name: 'Other' })

    expect(await singleLinkedProject(db)).toBeNull()
  })

  it('unlinks a server only from the project it is linked to', async () => {
    expect(await removeGuild(db, first, guild)).toBe(false)
    expect(await removeGuild(db, second, guild)).toBe(true)
    expect(await findGuild(db, guild)).toBeNull()
  })

  it('unlinks the servers of a deleted project with it', async () => {
    await db.delete(schema.projects).where(eq(schema.projects.id, first))

    expect(await findGuild(db, other)).toBeNull()
  })
})
