import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { joinThread } from '../../shared/limits'
import type { BrowserService } from '../browser/service'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { PublishError, type Publisher } from '../queue/publish'

import { xAccountPublisher, type BrowserPoster } from './x-browser-post'
import { XBlockedError, type BrowserReplier } from './x-reply'

const url = process.env.DATABASE_URL
const NOTES = 'https://github.com/acme/tool/releases/tag/v1.2.0'

function fakeService(opts: { signedIn?: boolean } = {}) {
  const calls: string[] = []
  const service: BrowserService = {
    viewerUrl: '/computer/',
    current: async () => ({ state: 'off' as const }),
    start: async (botId, mode, profile) => {
      calls.push(`start ${botId} ${mode} ${profile}`)
      return { state: 'on' as const, botId, mode, cdpPort: 9222, startedAt: '', lastUsedAt: '' }
    },
    signedIn: async () => opts.signedIn ?? true,
    stop: async () => {
      calls.push('stop')
    },
    touch: async () => {},
    cdpEndpoint: async () => 'http://10.0.0.2:9222',
  }
  return { service, calls }
}

describe.skipIf(!url)('posting on X from the account of the bot that wrote the card', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let herald: string
  const card = (over: Partial<Parameters<Publisher>[0]> = {}) => ({
    id: '00000000-0000-4000-8000-000000000003',
    projectId: project,
    agent: 'herald',
    title: null,
    body: joinThread(['The CLI now deploys from a tag.', NOTES]),
    media: [],
    attempt: 1,
    payload: { release: NOTES },
    ...over,
  })
  const api = vi.fn<Publisher>(async () => ({ externalUrl: 'https://x.com/i/status/1' }))

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [p] = await db
      .insert(schema.projects)
      .values({ name: 'X accounts', siteUrl: `https://x-accounts-${Date.now()}.example/` })
      .returning()
    project = p!.id
    const base = {
      projectId: project,
      stage: 'content' as const,
      role: 'X',
      voice: 'Plain.',
      instructions: 'Own X.',
      tools: [],
      tasks: [],
    }
    const [h] = await db
      .insert(schema.bots)
      .values({ ...base, handle: 'herald', name: 'Herald', browserProfile: 'x-acmedevs' })
      .returning()
    herald = h!.id
    await db
      .insert(schema.bots)
      .values({ ...base, handle: 'talon', name: 'Talon', browserProfile: 'x-acme' })
    await db.insert(schema.bots).values({ ...base, handle: 'quill', name: 'Quill' })
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it("posts the first post from the bot's Chrome and the link as a reply under it", async () => {
    const { service, calls } = fakeService()
    const post = vi.fn<BrowserPoster>(async () => ({
      externalUrl: 'https://x.com/acmedevs/status/10',
    }))
    const reply = vi.fn<BrowserReplier>(async () => ({
      externalUrl: 'https://x.com/acmedevs/status/11',
    }))

    const result = await xAccountPublisher({
      db,
      service,
      api,
      apiAccount: async () => 'acme',
      post,
      reply,
    })(card())

    expect(result).toEqual({ externalUrl: 'https://x.com/acmedevs/status/10' })
    expect(post).toHaveBeenCalledWith({
      endpoint: 'http://10.0.0.2:9222',
      text: 'The CLI now deploys from a tag.',
    })
    expect(reply).toHaveBeenCalledWith({
      endpoint: 'http://10.0.0.2:9222',
      postUrl: 'https://x.com/acmedevs/status/10',
      text: NOTES,
    })
    expect(calls).toEqual([`start ${herald} agent x-acmedevs`, 'stop'])
    expect(api).not.toHaveBeenCalled()
  })

  it('keeps the API for a bot whose profile is the account the API posts as', async () => {
    const { service, calls } = fakeService()
    const post = vi.fn<BrowserPoster>()

    await xAccountPublisher({ db, service, api, apiAccount: async () => 'acme', post })(
      card({ agent: 'talon' }),
    )

    expect(api).toHaveBeenCalledOnce()
    expect(post).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it("posts through the API of the bot's own account when that account is connected too", async () => {
    api.mockClear()
    const { service, calls } = fakeService()
    const post = vi.fn<BrowserPoster>()
    const own = vi.fn<Publisher>(async () => ({ externalUrl: 'https://x.com/i/status/7' }))
    const apiAs = vi.fn((_account: string) => own)

    const result = await xAccountPublisher({
      db,
      service,
      api,
      apiAccount: async () => 'acme',
      otherAccounts: () => ['acmedevs'],
      apiAs,
      post,
    })(card({ media: [{ url: 'https://cdn.example/film.mp4', alt: 'The release film' }] }))

    expect(result).toEqual({ externalUrl: 'https://x.com/i/status/7' })
    expect(apiAs).toHaveBeenCalledWith('acmedevs')
    expect(own).toHaveBeenCalledOnce()
    expect(api).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('keeps the API for a bot that only browses X as another account', async () => {
    api.mockClear()
    const { service, calls } = fakeService()
    const post = vi.fn<BrowserPoster>()
    const talon = eq(schema.bots.handle, 'talon')
    const mine = and(eq(schema.bots.projectId, project), talon)
    await db
      .update(schema.bots)
      .set({ browserProfile: 'x-someperson', postsWithXConnection: true })
      .where(mine)
    try {
      await xAccountPublisher({ db, service, api, apiAccount: async () => 'acme', post })(
        card({ agent: 'talon' }),
      )
    } finally {
      await db
        .update(schema.bots)
        .set({ browserProfile: 'x-acme', postsWithXConnection: false })
        .where(mine)
    }

    expect(api).toHaveBeenCalledOnce()
    expect(post).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('keeps the API for a bot with no X browser profile', async () => {
    api.mockClear()
    const post = vi.fn<BrowserPoster>()

    await xAccountPublisher({
      db,
      service: fakeService().service,
      api,
      apiAccount: async () => 'acme',
      post,
    })(card({ agent: 'quill' }))

    expect(api).toHaveBeenCalledOnce()
    expect(post).not.toHaveBeenCalled()
  })

  it('refuses a card with images, which the browser does not send, before opening Chrome', async () => {
    const { service, calls } = fakeService()

    const sent = xAccountPublisher({ db, service, api, apiAccount: async () => 'acme' })(
      card({ media: [{ url: '/api/images/1', alt: 'chart' }] }),
    )

    await expect(sent).rejects.toThrow('sends text only')
    expect(calls).toEqual([])
  })

  it('refuses without sending when the profile is signed out', async () => {
    const { service } = fakeService({ signedIn: false })

    const sent = xAccountPublisher({ db, service, api, apiAccount: async () => 'acme' })(card())

    await expect(sent).rejects.toThrow("sign in again on @herald's Computer tab")
  })

  it('refuses, retryable and with nothing sent, when the API account cannot be read', async () => {
    const post = vi.fn<BrowserPoster>()

    const error = await xAccountPublisher({
      db,
      service: fakeService().service,
      api,
      apiAccount: async () => {
        throw new Error('HTTP 503')
      },
      post,
    })(card()).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PublishError)
    expect(error).toMatchObject({ created: false, retryable: true })
    expect(post).not.toHaveBeenCalled()
  })

  it('reports the post that went out when the reply with the link fails, so nobody posts it twice', async () => {
    const { service, calls } = fakeService()

    const error = await xAccountPublisher({
      db,
      service,
      api,
      apiAccount: async () => 'acme',
      post: async () => ({ externalUrl: 'https://x.com/acmedevs/status/10' }),
      reply: async () => {
        throw new XBlockedError('X shows a captcha')
      },
    })(card()).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PublishError)
    expect(error).toMatchObject({ created: 'unknown', retryable: false })
    expect((error as Error).message).toContain('Already out: https://x.com/acmedevs/status/10')
    expect(calls.at(-1)).toBe('stop')
  })
})
