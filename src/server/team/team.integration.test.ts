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
  setTeamRules,
  TeamError,
  teamRules,
  autopilot,
  setAutopilot,
} from './store'
import { withTeamRules } from './rules'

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

  it('adds only the rules the owner wrote to a writing prompt', async () => {
    expect(await withTeamRules(db, a, 'You write posts.')).toBe('You write posts.')
    await setTeamRules(db, a, 'Never state a price.')
    const system = await withTeamRules(db, a, 'You write posts.')
    await setTeamRules(db, a, null)
    expect(system.startsWith('You write posts.')).toBe(true)
    expect(system).toContain('Never state a price.')
    expect(await withTeamRules(db, b, 'You write posts.')).toBe('You write posts.')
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

  it('keeps the default team rules until the owner writes some, then their own text', async () => {
    expect(await teamRules(db, a)).toBeNull()
    await setTeamRules(db, a, '  Ask before each draft.  ')
    expect(await teamRules(db, a)).toBe('Ask before each draft.')
    expect(await teamRules(db, b)).toBeNull()
  })

  it('keeps an empty text as no team rules, and null as the default again', async () => {
    await setTeamRules(db, a, '')
    expect(await teamRules(db, a)).toBe('')
    await setTeamRules(db, a, null)
    expect(await teamRules(db, a)).toBeNull()
  })

  it('keeps a project off autopilot until the owner turns it on, for that project only', async () => {
    expect(await autopilot(db, a)).toBe(false)
    await setAutopilot(db, a, true)
    expect(await autopilot(db, a)).toBe(true)
    expect(await autopilot(db, b)).toBe(false)
    await setAutopilot(db, a, false)
    expect(await autopilot(db, a)).toBe(false)
  })

  it('refuses team rules longer than the limit', async () => {
    await expect(setTeamRules(db, a, 'x'.repeat(4001))).rejects.toThrow(TeamError)
  })
})
