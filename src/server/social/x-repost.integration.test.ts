import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { BrowserBusyError, type BrowserService } from '../browser/service'
import { withBrowserTurn } from '../browser/turn'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { PublishError, PublishLaterError, type Publisher } from '../queue/publish'

import { queueXReply, XReplyError } from './drafts'
import { xReplyPublisher, type BrowserReplier } from './x-reply'
import { queueXRepost, xRepostPublisher, XRepostError, type BrowserReposter } from './x-repost'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-22T14:30:00Z')
const LAUNCH = 'https://x.com/getloopscale/status/300'

function fakeService() {
  const calls: string[] = []
  const service: BrowserService = {
    viewerUrl: '/computer/',
    current: async () => ({ state: 'off' as const }),
    start: async (botId, mode, profile) => {
      calls.push(`start ${botId} ${mode} ${profile}`)
      return { state: 'on' as const, botId, mode, cdpPort: 9222, startedAt: '', lastUsedAt: '' }
    },
    signedIn: async () => true,
    stop: async () => {
      calls.push('stop')
    },
    touch: async () => {},
    cdpEndpoint: async () => 'http://10.0.0.2:9222',
  }
  return { service, calls }
}

describe.skipIf(!url)('reposting and following a card on X from a bot browser', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let luis: string
  const card = (payload: Record<string, unknown>, channel = 'x-repost') =>
    ({
      id: '00000000-0000-4000-8000-000000000003',
      projectId: project,
      agent: 'luis',
      title: 'Repost',
      body: 'Repost',
      media: [],
      attempt: 1,
      channel,
      payload,
    }) as Parameters<Publisher>[0]
  const launchCard = async (status: string, externalUrl: string | null = null) => {
    const [row] = await db
      .insert(schema.drafts)
      .values({
        projectId: project,
        agent: 'talon',
        channel: 'x',
        body: 'Introducing LoopFactory',
        status,
        externalUrl,
        publishedAt: status === 'published' ? now : null,
      })
      .returning()
    return row!.id
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [p] = await db
      .insert(schema.projects)
      .values({ name: 'X reposts', siteUrl: `https://x-reposts-${Date.now()}.example/` })
      .returning()
    project = p!.id
    const base = {
      projectId: project,
      stage: 'content' as const,
      role: 'X',
      voice: 'Plain.',
      instructions: 'Own X.',
      tools: ['queue_x_repost', 'queue_x_reply'],
      tasks: [],
    }
    const [b] = await db
      .insert(schema.bots)
      .values({ ...base, handle: 'luis', name: 'Luis', browserProfile: 'x-luisgutenberg' })
      .returning()
    luis = b!.id
    await db.insert(schema.bots).values({ ...base, handle: 'talon', name: 'Talon' })
  })

  beforeEach(async () => {
    await db.delete(schema.drafts).where(eq(schema.drafts.projectId, project))
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it("reposts the post from the bot's X profile, then lets Chrome go", async () => {
    const { service, calls } = fakeService()
    const repost = vi.fn<BrowserReposter>(async ({ postUrl }) => ({ externalUrl: postUrl }))

    const result = await xRepostPublisher({ db, service, repost, now: () => now })(
      card({ repostOf: LAUNCH }),
    )

    expect(result).toEqual({ externalUrl: LAUNCH })
    expect(repost).toHaveBeenCalledWith({ endpoint: 'http://10.0.0.2:9222', postUrl: LAUNCH })
    expect(calls).toEqual([`start ${luis} agent x-luisgutenberg`, 'stop'])
  })

  it('tries again in two minutes, without opening Chrome, while another browser action runs', async () => {
    const { service, calls } = fakeService()
    const repost = vi.fn<BrowserReposter>(async ({ postUrl }) => ({ externalUrl: postUrl }))
    let release = () => {}
    const other = withBrowserTurn(service, 'other-bot', 'x-other', async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })

    const error = await xRepostPublisher({ db, service, repost, now: () => now })(
      card({ repostOf: LAUNCH }),
    ).catch((e: unknown) => e)
    release()
    await other

    expect(error).toBeInstanceOf(PublishLaterError)
    expect(error instanceof PublishLaterError && error.at).toEqual(
      new Date(now.getTime() + 2 * 60_000),
    )
    expect(repost).not.toHaveBeenCalled()
    expect(calls.filter((c) => c.includes(luis))).toEqual([])
  })

  it('tries again in two minutes when another bot has Chrome in the browser service', async () => {
    const { service } = fakeService()
    service.start = async () => {
      throw new BrowserBusyError('gauge-bot')
    }
    const repost = vi.fn<BrowserReposter>()

    const error = await xRepostPublisher({ db, service, repost, now: () => now })(
      card({ repostOf: LAUNCH }),
    ).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PublishLaterError)
    expect(error instanceof PublishLaterError && error.at).toEqual(
      new Date(now.getTime() + 2 * 60_000),
    )
    expect(repost).not.toHaveBeenCalled()
  })

  it('waits, without opening Chrome, while the card it follows has not gone out', async () => {
    const launch = await launchCard('scheduled')
    const { service, calls } = fakeService()
    const repost = vi.fn<BrowserReposter>()

    const error = await xRepostPublisher({ db, service, repost, now: () => now })(
      card({ afterCard: launch }),
    ).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PublishLaterError)
    expect(error instanceof PublishLaterError && error.at).toEqual(
      new Date(now.getTime() + 10 * 60_000),
    )
    expect(repost).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('reposts the post the followed card published', async () => {
    const launch = await launchCard('published', LAUNCH)
    const { service } = fakeService()
    const repost = vi.fn<BrowserReposter>(async ({ postUrl }) => ({ externalUrl: postUrl }))

    await xRepostPublisher({ db, service, repost, now: () => now })(card({ afterCard: launch }))

    expect(repost).toHaveBeenCalledWith({ endpoint: 'http://10.0.0.2:9222', postUrl: LAUNCH })
  })

  it('replies under the post the followed card published', async () => {
    const launch = await launchCard('published', LAUNCH)
    const { service } = fakeService()
    const reply = vi.fn<BrowserReplier>(async () => ({
      externalUrl: 'https://x.com/luisgutenberg/status/301',
    }))

    await xReplyPublisher({ db, service, reply, now: () => now })({
      ...card({ afterCard: launch }, 'x-reply'),
      body: 'We run it on our own repositories.',
    })

    expect(reply).toHaveBeenCalledWith({
      endpoint: 'http://10.0.0.2:9222',
      postUrl: LAUNCH,
      text: 'We run it on our own repositories.',
    })
  })

  it('refuses for good when the card it follows was skipped', async () => {
    const launch = await launchCard('skipped')
    const { service } = fakeService()

    const error = await xRepostPublisher({ db, service, repost: vi.fn(), now: () => now })(
      card({ afterCard: launch }),
    ).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PublishError)
    expect(error).toMatchObject({ created: false, retryable: false })
    expect(error instanceof Error && error.message).toMatch(/skipped/)
  })

  it('pauses reposts for a day once X asked the account for a check on a reply', async () => {
    await db.insert(schema.drafts).values({
      projectId: project,
      agent: 'luis',
      channel: 'x-reply',
      body: 'Earlier reply',
      status: 'failed',
      error: 'X asked the account for a check (X shows a captcha)',
      createdAt: new Date(now.getTime() - 60_000),
      payload: { replyTo: 'https://x.com/other/status/1' },
    })
    const repost = vi.fn<BrowserReposter>()

    const error = await xRepostPublisher({
      db,
      service: fakeService().service,
      repost,
      now: () => now,
    })(card({ repostOf: LAUNCH })).catch((e: unknown) => e)

    expect(error instanceof Error && error.message).toMatch(/paused/)
    expect(repost).not.toHaveBeenCalled()
  })

  it('queues a repost that follows an X card, and refuses a second one of the same card', async () => {
    const launch = await launchCard('scheduled')

    const queued = await queueXRepost(db, {
      projectId: project,
      agent: 'luis',
      afterCard: launch,
      rationale: 'Our launch',
    })

    expect(queued.channel).toBe('x-repost')
    expect(queued.payload).toEqual({ afterCard: launch })
    await expect(
      queueXRepost(db, {
        projectId: project,
        agent: 'luis',
        afterCard: launch,
        rationale: 'again',
      }),
    ).rejects.toThrow(XRepostError)
  })

  it('refuses to follow a card that is not an X post', async () => {
    const [linkedin] = await db
      .insert(schema.drafts)
      .values({ projectId: project, agent: 'talon', channel: 'linkedin', body: 'Post' })
      .returning()

    await expect(
      queueXReply(db, {
        projectId: project,
        agent: 'luis',
        afterCard: linkedin!.id,
        reply: 'We run it on our own repositories.',
        rationale: 'Our launch',
      }),
    ).rejects.toThrow(XReplyError)
  })
})
