import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { studioAvatars } from './studio-avatars'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the faces a film shows', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  const project = async () => {
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'Faces', siteUrl: `https://faces-${created.length}-${Date.now()}.example/` })
      .returning()
    created.push(row!.id)
    return row!.id
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    for (const id of created) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('draws the preset team when the project has no agents yet', async () => {
    const avatars = await studioAvatars(db, await project())

    expect(avatars.map((a) => a.name)).toContain('Quill')
    expect(avatars.find((a) => a.handle === 'quill')?.svg).toMatch(/^<svg/)
  })

  it('draws the project agents that are on, and leaves out the ones turned off', async () => {
    const id = await project()
    await db.insert(schema.bots).values([
      {
        projectId: id,
        handle: 'talon',
        name: 'Talon',
        stage: 'content',
        role: 'Posts on X',
        voice: 'Short.',
        instructions: 'Post.',
        tools: [],
        tasks: [],
        enabled: true,
      },
      {
        projectId: id,
        handle: 'mute',
        name: 'Mute',
        stage: 'content',
        role: 'Off',
        voice: 'None.',
        instructions: 'None.',
        tools: [],
        tasks: [],
        enabled: false,
      },
    ])

    expect((await studioAvatars(db, id)).map((a) => a.name)).toEqual(['Talon'])
  })
})
