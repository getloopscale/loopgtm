import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { actOnComputer, computerState, viewerAccess } from './computer'
import {
  BrowserBusyError,
  type BrowserMode,
  type BrowserService,
  type BrowserSession,
} from './service'

/** The browser service in memory: one Chrome at a time, as the real one. */
function fakeService(session: BrowserSession = { state: 'off' }) {
  const state = { session, touched: 0 }
  const service: BrowserService = {
    viewerUrl: '/computer/',
    current: async () => state.session,
    async start(botId: string, mode: BrowserMode) {
      if (state.session.state === 'on' && state.session.botId !== botId) {
        throw new BrowserBusyError(state.session.botId)
      }
      state.session = { state: 'on', botId, mode, startedAt: 't0', lastUsedAt: 't0' }
      return state.session
    },
    async stop() {
      state.session = { state: 'off' }
    },
    async touch() {
      state.touched++
    },
    cdpEndpoint: async () => 'http://127.0.0.1:9223',
    signedIn: async () => true,
  }
  return { service, state }
}

describe('viewerAccess', () => {
  it('keeps the screen closed while no Chrome is on', async () => {
    const { service } = fakeService()

    expect(await viewerAccess(service)).toEqual({ open: false })
  })

  it('opens the screen while a Chrome is on and counts it as use', async () => {
    const { service, state } = fakeService({
      state: 'on',
      botId: 'b',
      mode: 'agent',
      startedAt: 't',
      lastUsedAt: 't',
    })

    expect(await viewerAccess(service)).toEqual({ open: true })
    expect(state.touched).toBe(1)
  })
})

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

describe.skipIf(!url)("a bot's computer", () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let scoutId: string
  let quillId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'computer', siteUrl: `https://computer.test/?run=${Date.now()}` })
      .returning()
    projectId = project!.id
    const bot = (handle: string, name: string) => ({
      projectId,
      handle,
      name,
      stage: 'measurement' as const,
      role: 'r',
      voice: 'v',
      instructions: 'i',
      tools: ['browser'],
      tasks: [],
    })
    const [scout, quill] = await db
      .insert(schema.bots)
      .values([bot('scout', 'Scout'), bot('quill', 'Quill')])
      .returning()
    scoutId = scout!.id
    quillId = quill!.id
  })

  afterAll(async () => {
    await pool?.end()
  })

  it('hands keyboard and mouse to the owner on take', async () => {
    const { service, state } = fakeService()

    const after = await actOnComputer(db, service, projectId, 'scout', 'take')

    expect(after).toMatchObject({ state: 'owner' })
    expect(state.session).toMatchObject({ botId: scoutId, mode: 'login' })
  })

  it('gives the screen back to the bot, view only, on release', async () => {
    const { service, state } = fakeService({
      state: 'on',
      botId: scoutId,
      mode: 'login',
      startedAt: 't',
      lastUsedAt: 't',
    })

    const after = await actOnComputer(db, service, projectId, 'scout', 'release')

    expect(after).toMatchObject({ state: 'watching' })
    expect(after.state === 'watching' && after.viewerUrl).toContain('view_only=1')
    expect(state.session).toMatchObject({ botId: scoutId, mode: 'agent' })
  })

  it('names the teammate that has the browser and leaves its Chrome alone', async () => {
    const theirs: BrowserSession = {
      state: 'on',
      botId: quillId,
      mode: 'agent',
      startedAt: 't',
      lastUsedAt: 't',
    }
    const { service, state } = fakeService(theirs)

    const after = await actOnComputer(db, service, projectId, 'scout', 'take')

    expect(after).toEqual({ state: 'busy', botHandle: 'quill', botName: 'Quill' })
    expect(state.session).toEqual(theirs)
  })

  it("does not turn off a teammate's Chrome on stop", async () => {
    const theirs: BrowserSession = {
      state: 'on',
      botId: quillId,
      mode: 'agent',
      startedAt: 't',
      lastUsedAt: 't',
    }
    const { service, state } = fakeService(theirs)

    await actOnComputer(db, service, projectId, 'scout', 'stop')

    expect(state.session).toEqual(theirs)
  })

  it('reads off when no Chrome is on', async () => {
    const { service } = fakeService()

    expect(await computerState(db, service, projectId, 'scout')).toEqual({ state: 'off' })
  })
})
