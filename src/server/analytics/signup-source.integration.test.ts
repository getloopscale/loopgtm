import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { setSignupsDatabase, signupsDatabase } from './signup-source'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the sign up source of a project in Postgres', () => {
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
        { name: 'Signups A', siteUrl: `https://signups-a-${Date.now()}.example/` },
        { name: 'Signups B', siteUrl: `https://signups-b-${Date.now()}.example/` },
      ])
      .returning()
    a = rows[0]!.id
    b = rows[1]!.id
  })

  afterAll(async () => {
    for (const id of [a, b])
      if (id) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('starts with no sign up source', async () => {
    expect(await signupsDatabase(db, a)).toBeNull()
  })

  it('sets the database on one project without touching another', async () => {
    const id = randomUUID()
    expect(await setSignupsDatabase(db, a, id)).toBe(true)
    expect(await signupsDatabase(db, a)).toBe(id)
    expect(await signupsDatabase(db, b)).toBeNull()
  })

  it('clears the database', async () => {
    await setSignupsDatabase(db, b, randomUUID())
    await setSignupsDatabase(db, b, null)
    expect(await signupsDatabase(db, b)).toBeNull()
  })

  it('says a project that does not exist is not there', async () => {
    expect(await signupsDatabase(db, randomUUID())).toBeUndefined()
    expect(await setSignupsDatabase(db, randomUUID(), randomUUID())).toBe(false)
  })
})
