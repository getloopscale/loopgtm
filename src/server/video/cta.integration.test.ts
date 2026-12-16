import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { readVideoCta, setVideoCta } from './cta'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('where promo videos send people', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Cta', siteUrl: `https://cta-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('keeps the waitlist address until it is cleared back to the site', async () => {
    await setVideoCta(db, projectId, 'https://cta.example/#waitlist')
    expect(await readVideoCta(db, projectId)).toBe('https://cta.example/#waitlist')

    await setVideoCta(db, projectId, null)
    expect(await readVideoCta(db, projectId)).toBeNull()
  })

  it('tells a missing project apart from one without an address', async () => {
    const missing = '00000000-0000-4000-8000-000000000000'

    expect(await readVideoCta(db, missing)).toBeUndefined()
    expect(await setVideoCta(db, missing, null)).toBe(false)
  })
})
