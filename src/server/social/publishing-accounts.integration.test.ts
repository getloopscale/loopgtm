import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { addDraft } from '../queue/store'
import { cardAccount } from './accounts'
import { publishingAccounts, type PublishingAccountsDeps } from './publishing-accounts'
import { XTokenError } from './x'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the accounts a project posts from', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  const deps = (over: Partial<PublishingAccountsDeps> = {}): PublishingAccountsDeps => ({
    apiAccount: async () => 'acme',
    xConnected: true,
    linkedinConnected: true,
    signedIn: async (profile) => profile !== 'x-acmedevs',
    computerLink: (_project, handle) => `/bots?bot=${handle}`,
    ...over,
  })
  const read = async (over: Partial<PublishingAccountsDeps> = {}) => {
    const view = await publishingAccounts(db, projectId, deps(over))
    if (!view) throw new Error('The project is gone')
    return view
  }
  const publish = async (agent: string, channel: string, externalUrl: string, at: string) => {
    const card = await addDraft(db, { projectId, agent, channel, body: 'Hi' })
    await db
      .update(schema.drafts)
      .set({ status: 'published', externalUrl, publishedAt: new Date(at) })
      .where(eq(schema.drafts.id, card.id))
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [p] = await db
      .insert(schema.projects)
      .values({
        name: 'Acme',
        siteUrl: `https://www.accounts-${Date.now()}.example/`,
        linkedinPage: '42',
      })
      .returning()
    projectId = p!.id
    const bot = (
      handle: string,
      browserProfile: string | null,
      over: Partial<typeof schema.bots.$inferInsert> = {},
    ) => ({
      projectId,
      handle,
      name: handle.charAt(0).toUpperCase() + handle.slice(1),
      stage: 'content',
      role: 'Posts',
      voice: 'Plain.',
      instructions: 'Post.',
      tools: [],
      tasks: [],
      browserProfile,
      ...over,
    })
    await db
      .insert(schema.bots)
      .values([
        bot('talon', 'x-someperson', { tools: ['queue_x_post'], postsWithXConnection: true }),
        bot('luis', 'x-someperson'),
        bot('herald', 'x-acmedevs', { tasks: ['release-posts'] }),
        bot('ledger', 'linkedin-mariana', { tools: ['queue_linkedin_post'] }),
        bot('gone', 'x-old', { tools: ['queue_x_post'], enabled: false }),
      ])
    await publish('talon', 'x', 'https://x.com/i/status/1', '2026-12-13T10:00:00Z')
    await publish('talon', 'x', 'https://x.com/i/status/2', '2026-12-14T10:00:00Z')
    await publish('releases', 'linkedin', 'https://linkedin.example/3', '2026-12-14T11:00:00Z')
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('says who uses each account, whether its sign-in holds and what went out there last', async () => {
    const { accounts } = await read()

    expect(
      accounts.map((a) => [
        a.platform,
        a.name,
        a.bots.map((b) => `${b.name} ${b.use}`),
        a.status,
        a.lastPost?.url ?? null,
      ]),
    ).toEqual([
      ['x', '@acme', ['Talon posts'], 'ready', 'https://x.com/i/status/2'],
      ['x', '@acmedevs', ['Herald posts'], 'signed_out', null],
      ['x', '@someperson', ['Luis browses', 'Talon replies'], 'ready', null],
      ['linkedin', 'Acme', ['Ledger posts'], 'ready', null],
      ['linkedin', null, [], 'blocked', 'https://linkedin.example/3'],
      ['blog', accounts.at(-1)!.name, [], 'not_connected', null],
    ])
    expect(accounts[1]!.fixPath).toBe('/bots?bot=herald')
  })

  it("lists a bot's own connected account as a connection, beside the browser it signs in to", async () => {
    await publish('herald', 'x', 'https://x.com/i/status/4', '2026-12-15T10:00:00Z')
    try {
      const { accounts } = await read({ otherAccounts: ['acmedevs'] })

      expect(
        accounts
          .filter((a) => a.platform === 'x')
          .map((a) => [
            a.name,
            a.via,
            a.bots.map((b) => `${b.name} ${b.use}`),
            a.status,
            a.lastPost?.url ?? null,
          ]),
      ).toEqual([
        ['@acme', 'connection', ['Talon posts'], 'ready', 'https://x.com/i/status/2'],
        ['@acmedevs', 'connection', ['Herald posts'], 'ready', 'https://x.com/i/status/4'],
        ['@acmedevs', 'browser', ['Herald browses'], 'signed_out', null],
        ['@someperson', 'browser', ['Luis browses', 'Talon replies'], 'ready', null],
      ])
    } finally {
      await db
        .delete(schema.drafts)
        .where(and(eq(schema.drafts.projectId, projectId), eq(schema.drafts.agent, 'herald')))
    }
  })

  it('offers the choice of account only where a bot posts and browses as different ones', async () => {
    expect((await read()).choices).toEqual([
      { handle: 'herald', name: 'Herald', browserAccount: 'acmedevs', withConnection: false },
      { handle: 'talon', name: 'Talon', browserAccount: 'someperson', withConnection: true },
    ])
  })

  it('still lists the other accounts when X refuses its connection', async () => {
    const { accounts } = await read({
      apiAccount: async () => {
        throw new XTokenError('refused', 401)
      },
    })
    expect(accounts[0]).toMatchObject({ status: 'signed_out', fixPath: '/api/connect/x' })
    expect(accounts).toHaveLength(6)
  })

  it('does not claim a sign-in it could not check', async () => {
    const { accounts } = await read({ signedIn: null })
    expect(accounts.filter((a) => a.via === 'browser').map((a) => a.status)).toEqual([
      'unknown',
      'unknown',
      'unknown',
    ])
  })

  it('names on the card the account the post goes out from', async () => {
    const on = (agent: string, channel: string) =>
      cardAccount(db, { projectId, agent, channel }, async () => 'acme', [])

    expect(await on('talon', 'x')).toBe('@acme on X')
    expect(await on('talon', 'x-reply')).toBe('@someperson on X')
    expect(await on('herald', 'x')).toBe('@acmedevs on X')
    expect(await on('ledger', 'linkedin')).toBe('the Acme company page on LinkedIn')
    expect(await on('releases', 'linkedin')).toContain('no account')
    expect(await on('luis', 'meeting')).toBeNull()
  })
})
