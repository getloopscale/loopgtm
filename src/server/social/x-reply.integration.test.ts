import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { BrowserBusyError, type BrowserService } from '../browser/service'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { PublishError, PublishLaterError, type Publisher } from '../queue/publish'

import { XBlockedError, xReplyPublisher, type BrowserReplier } from './x-reply'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-15T15:00:00Z')
const POST = 'https://x.com/someone/status/100'

function fakeService(opts: { signedIn?: boolean; busy?: boolean } = {}) {
  const calls: string[] = []
  const service: BrowserService = {
    viewerUrl: '/computer/',
    current: async () => ({ state: 'off' as const }),
    start: async (botId, mode, profile) => {
      if (opts.busy) throw new BrowserBusyError('another-bot')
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

describe.skipIf(!url)("replying on X from the bot's browser", () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let talon: string
  const card = (over: Partial<Parameters<Publisher>[0]> = {}) => ({
    id: '00000000-0000-4000-8000-000000000002',
    projectId: project,
    agent: 'talon',
    title: 'Reply to @someone',
    body: 'Cold starts were 80% of it for us.',
    media: [],
    attempt: 1,
    payload: { replyTo: POST },
    ...over,
  })
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000)
  const publishedReply = (at: Date, error: string | null = null) =>
    db.insert(schema.drafts).values({
      projectId: project,
      agent: 'talon',
      channel: 'x-reply',
      body: 'Earlier reply',
      status: error ? 'failed' : 'published',
      error,
      publishedAt: error ? null : at,
      createdAt: at,
      payload: { replyTo: 'https://x.com/other/status/1' },
    })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [p] = await db
      .insert(schema.projects)
      .values({ name: 'X replies', siteUrl: `https://x-replies-${Date.now()}.example/` })
      .returning()
    project = p!.id
    const base = {
      projectId: project,
      stage: 'content' as const,
      role: 'X',
      voice: 'Plain.',
      instructions: 'Own X.',
      tools: ['queue_x_post'],
      tasks: [],
    }
    const [b] = await db
      .insert(schema.bots)
      .values({ ...base, handle: 'talon', name: 'Talon', browserProfile: 'x-luis' })
      .returning()
    talon = b!.id
    await db.insert(schema.bots).values({ ...base, handle: 'quill', name: 'Quill' })
  })

  beforeEach(async () => {
    await db.delete(schema.drafts).where(eq(schema.drafts.projectId, project))
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it("posts the reply under the post from the bot's X profile, then lets Chrome go", async () => {
    const { service, calls } = fakeService()
    const reply = vi.fn<BrowserReplier>(async () => ({
      externalUrl: 'https://x.com/luis/status/200',
    }))

    const result = await xReplyPublisher({ db, service, reply, now: () => now })(card())

    expect(result).toEqual({ externalUrl: 'https://x.com/luis/status/200' })
    expect(reply).toHaveBeenCalledWith({
      endpoint: 'http://10.0.0.2:9222',
      postUrl: POST,
      text: 'Cold starts were 80% of it for us.',
    })
    expect(calls).toEqual([`start ${talon} agent x-luis`, 'stop'])
  })

  it('holds a reply that would follow the last one too soon, without opening Chrome', async () => {
    await publishedReply(minutesAgo(3))
    const { service, calls } = fakeService()
    const reply = vi.fn<BrowserReplier>()

    const error = await xReplyPublisher({ db, service, reply, now: () => now, jitter: () => 0 })(
      card(),
    ).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PublishLaterError)
    expect(error instanceof PublishLaterError && error.at).toEqual(minutesAgo(3 - 12))
    expect(reply).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('holds the fifth reply of a day until the first is 24 hours old', async () => {
    for (const m of [600, 400, 200, 60]) await publishedReply(minutesAgo(m))
    const { service } = fakeService()

    const error = await xReplyPublisher({ db, service, reply: vi.fn(), now: () => now })(
      card(),
    ).catch((e: unknown) => e)

    expect(error instanceof PublishLaterError && error.at).toEqual(minutesAgo(600 - 24 * 60))
  })

  it('stops every reply for a day once X asked the account for a check', async () => {
    const { service } = fakeService()
    const blocked = vi.fn<BrowserReplier>(async () => {
      throw new XBlockedError('X shows a captcha')
    })
    const first = await xReplyPublisher({ db, service, reply: blocked, now: () => now })(
      card(),
    ).catch((e: unknown) => e)
    expect(first).toMatchObject({ created: false, retryable: false })
    expect(first instanceof Error && first.message).toMatch(/captcha/)
    await publishedReply(minutesAgo(1), first instanceof Error ? first.message : '')

    const reply = vi.fn<BrowserReplier>()
    const next = await xReplyPublisher({ db, service, reply, now: () => now })(card()).catch(
      (e: unknown) => e,
    )

    expect(next).toMatchObject({ created: false, retryable: false })
    expect(next instanceof Error && next.message).toMatch(/paused/)
    expect(reply).not.toHaveBeenCalled()
  })

  it('refuses a reply from a bot with no X browser profile', async () => {
    const error = await xReplyPublisher({
      db,
      service: fakeService().service,
      reply: vi.fn(),
      now: () => now,
    })(card({ agent: 'quill' })).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(PublishError)
    expect(error).toMatchObject({ created: false, retryable: false })
  })

  it('refuses, and lets the card wait, when the X account in the profile is signed out', async () => {
    const reply = vi.fn<BrowserReplier>()
    const error = await xReplyPublisher({
      db,
      service: fakeService({ signedIn: false }).service,
      reply,
      now: () => now,
    })(card()).catch((e: unknown) => e)
    expect(error).toMatchObject({ created: false, retryable: false })
    expect(reply).not.toHaveBeenCalled()
  })

  it('asks for a check when the browser fails after pressing Reply', async () => {
    const reply = vi.fn<BrowserReplier>(async () => {
      throw new Error('Target closed')
    })
    const error = await xReplyPublisher({
      db,
      service: fakeService().service,
      reply,
      now: () => now,
    })(card()).catch((e: unknown) => e)
    expect(error).toMatchObject({ created: 'unknown' })
  })
})
