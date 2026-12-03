import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import {
  inviteMember,
  listMembers,
  memberProjects,
  removeMember,
  roleIn,
  setProjectLanguage,
  TeamError,
} from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('project members in Postgres', () => {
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
        { name: 'Team A', siteUrl: `https://team-a-${Date.now()}.example/` },
        { name: 'Team B', siteUrl: `https://team-b-${Date.now()}.example/` },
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

  it('invites a GitHub login to one project with a role, case blind', async () => {
    await inviteMember(db, { projectId: a, login: 'Octo-Cat', role: 'viewer' })
    expect(await roleIn(db, a, 'octo-cat')).toBe('viewer')
    expect(await roleIn(db, b, 'octo-cat')).toBeNull()
    expect(await memberProjects(db, 'OCTO-CAT')).toEqual([a])
  })

  it('changes the role when the same login is invited again', async () => {
    await inviteMember(db, { projectId: a, login: 'octo-cat', role: 'editor' })
    expect(await roleIn(db, a, 'octo-cat')).toBe('editor')
    expect((await listMembers(db, a)).map((m) => [m.login, m.role])).toEqual([
      ['octo-cat', 'editor'],
    ])
  })

  it('refuses a login GitHub would not accept', async () => {
    await expect(
      inviteMember(db, { projectId: a, login: 'not a login', role: 'viewer' }),
    ).rejects.toBeInstanceOf(TeamError)
  })

  it('removes a member, who then has no project', async () => {
    await removeMember(db, a, 'octo-cat')
    expect(await roleIn(db, a, 'octo-cat')).toBeNull()
    expect(await memberProjects(db, 'octo-cat')).toEqual([])
  })

  it('keeps a language per project, English unless set', async () => {
    const [before] = await db.select().from(schema.projects).where(eq(schema.projects.id, b))
    expect(before!.language).toBe('en')
    await setProjectLanguage(db, b, 'pt-BR')
    const [after] = await db.select().from(schema.projects).where(eq(schema.projects.id, b))
    expect(after!.language).toBe('pt-BR')
  })
})
