import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { signedOutProfiles } from './sign-ins'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the shared browser profiles whose sign-in dropped', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  const bot = (handle: string, browserProfile: string | null, enabled = true) => ({
    projectId,
    handle,
    name: handle,
    stage: 'content',
    role: 'r',
    voice: 'v',
    instructions: 'i',
    tools: ['browser'],
    tasks: [],
    browserProfile,
    enabled,
  })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Acme', siteUrl: `https://sign-ins-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    await db
      .insert(schema.bots)
      .values([
        bot('talon', 'x-signins'),
        bot('luis', 'x-signins'),
        bot('quill', 'linkedin-signins'),
        bot('atlas', 'research'),
        bot('relay', null),
        bot('gauge', 'google-signins', false),
      ])
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  // The profile names are this file's own: other files run at the same time on the same database.
  it('checks each shared profile of a known site once, and names the ones signed out', async () => {
    const asked: string[] = []
    const signedIn = async (profile: string, site: string) => {
      asked.push(`${profile}:${site}`)
      return profile !== 'x-signins'
    }

    const out = await signedOutProfiles(db, signedIn)

    expect(asked.filter((a) => a.includes('-signins:'))).toEqual(
      expect.arrayContaining(['x-signins:x', 'linkedin-signins:linkedin']),
    )
    expect(asked.filter((a) => a === 'x-signins:x')).toHaveLength(1)
    expect(asked.some((a) => a.startsWith('research') || a.startsWith('google-signins'))).toBe(
      false,
    )
    expect(out.filter((o) => o.projectId === projectId)).toEqual([
      { projectId, profile: 'x-signins', site: 'x', bots: ['luis', 'talon'] },
    ])
  })
})
