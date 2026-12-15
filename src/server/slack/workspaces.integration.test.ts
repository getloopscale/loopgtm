import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { lastBotInChat } from '../bots/conversation'
import type { Database } from '../db'
import * as schema from '../db/schema'
import {
  findWorkspace,
  listWorkspaces,
  readBotToken,
  removeWorkspace,
  saveWorkspace,
  setWorkspaceChannels,
  slackTokenStore,
  tokenKey,
} from './workspaces'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('linking a Slack workspace to a project', () => {
  let pool: pg.Pool
  let db: Database
  let home: string
  let first: string
  let second: string
  // An id no real workspace has, so parallel runs never meet.
  const team = `TTEST${Date.now()}`

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    home = await mkdtemp(join(tmpdir(), 'slack-tokens-'))
    const made = await db
      .insert(schema.projects)
      .values([
        { name: 'Slack one', siteUrl: `https://slack-one-${Date.now()}.example/` },
        { name: 'Slack two', siteUrl: `https://slack-two-${Date.now()}.example/` },
      ])
      .returning()
    first = made[0]!.id
    second = made[1]!.id
  })

  afterAll(async () => {
    await db.delete(schema.projects).where(eq(schema.projects.id, first))
    await db.delete(schema.projects).where(eq(schema.projects.id, second))
    await pool.end()
    await rm(home, { recursive: true, force: true })
  })

  it('links a workspace, and moves it to the project that added the app last', async () => {
    await saveWorkspace(db, { teamId: team, projectId: first, name: 'Acme', botUserId: 'UBOT' })
    await saveWorkspace(db, { teamId: team, projectId: second, name: 'Acme Inc', botUserId: 'UB2' })

    expect(await findWorkspace(db, team)).toEqual({
      teamId: team,
      projectId: second,
      name: 'Acme Inc',
      botUserId: 'UB2',
      answerChannelId: null,
    })
    expect(await listWorkspaces(db, first)).toEqual([])
    expect((await listWorkspaces(db, second)).map((w) => w.name)).toEqual(['Acme Inc'])
  })

  it('keeps the channel a workspace answers in, and the next install leaves it', async () => {
    expect(await setWorkspaceChannels(db, first, team, { answerChannelId: 'CGTM' })).toBe(false)
    expect(await setWorkspaceChannels(db, second, team, { answerChannelId: 'CGTM' })).toBe(true)
    await saveWorkspace(db, { teamId: team, projectId: second, name: 'Acme Inc', botUserId: 'UB2' })

    expect((await findWorkspace(db, team))?.answerChannelId).toBe('CGTM')
    expect((await listWorkspaces(db, second))[0]?.answerChannelId).toBe('CGTM')
  })

  it('disconnects only a workspace of the project, and blanks its token', async () => {
    const store = slackTokenStore({ LOOPZERO_AUTH_HOME: home })
    await store.set(tokenKey(team), 'xoxb-fixture')

    expect(await removeWorkspace(db, store, first, team)).toBe(false)
    expect(await readBotToken(store, team)).toBe('xoxb-fixture')
    expect(await removeWorkspace(db, store, second, team)).toBe(true)

    expect(await findWorkspace(db, team)).toBeNull()
    expect(await readBotToken(store, team)).toBeNull()
  })

  it('knows which teammate last answered in a conversation', async () => {
    const bots = await db
      .insert(schema.bots)
      .values(
        ['quill', 'gauge'].map((handle) => ({
          projectId: first,
          handle,
          name: handle,
          stage: 'content',
          role: 'r',
          voice: 'v',
          instructions: 'i',
          tools: [],
          tasks: [],
        })),
      )
      .returning()
    const key = `slack:${team}:C1:1.100`
    const said = (botId: string, role: string, at: string) => ({
      botId,
      role,
      channel: 'group',
      chatKey: key,
      text: 'x',
      createdAt: new Date(at),
    })
    await db
      .insert(schema.botMessages)
      .values([
        said(bots[0]!.id, 'bot', '2026-12-06T10:00:00Z'),
        said(bots[1]!.id, 'bot', '2026-12-06T10:05:00Z'),
        said(bots[0]!.id, 'owner', '2026-12-06T10:10:00Z'),
      ])

    expect(await lastBotInChat(db, first, key)).toBe('gauge')
    expect(await lastBotInChat(db, first, `slack:${team}:C1:9.9`)).toBeNull()
    expect(await lastBotInChat(db, second, key)).toBeNull()
  })
})
