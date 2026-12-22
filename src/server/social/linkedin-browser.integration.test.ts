import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { BrowserBusyError, type BrowserService } from '../browser/service'
import type { Database } from '../db'
import * as schema from '../db/schema'
import type { MediaFile } from './card-media'
import { PublishError, PublishLaterError, type Publisher } from '../queue/publish'
import {
  linkedinAccountPublisher,
  NothingPostedError,
  type BrowserPoster,
} from './linkedin-browser'

const url = process.env.DATABASE_URL
const POST = 'https://www.linkedin.com/feed/update/urn:li:activity:7/'
const VIDEO =
  '/api/projects/00000000-0000-4000-8000-0000000000bb/videos/00000000-0000-4000-8000-0000000000aa?ratio=1:1'

/** Loads every card file as a small one, named after its address. */
const load = async (url: string): Promise<MediaFile> => ({
  name: url.includes('/videos/') ? 'demo.mp4' : 'slide.png',
  mimeType: url.includes('/videos/') ? 'video/mp4' : 'image/png',
  buffer: Buffer.from(url),
})

function fakeService(
  opts: { signedIn?: boolean; busy?: boolean } = {},
): BrowserService & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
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
  } as BrowserService & { calls: string[] }
}

describe.skipIf(!url)(
  'publishing a LinkedIn card from the browser of the bot that wrote it',
  () => {
    let pool: pg.Pool
    let db: Database
    let project: string
    let ledger: string

    const card = (agent: string, extra: Partial<Parameters<Publisher>[0]> = {}) => ({
      id: '00000000-0000-4000-8000-000000000001',
      projectId: project,
      agent,
      title: null,
      body: 'Cortamos o deploy.\n\nVocê mede o seu?\n\n#devops #agentes',
      media: [],
      attempt: 1,
      ...extra,
    })

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: url })
      db = drizzle(pool, { schema })
      await migrate(db, { migrationsFolder: 'drizzle' })
      const [p] = await db
        .insert(schema.projects)
        .values({ name: 'Browser post', siteUrl: `https://browser-post-${Date.now()}.example/` })
        .returning()
      project = p!.id
      const base = {
        projectId: project,
        stage: 'content' as const,
        role: 'LinkedIn',
        voice: 'Plain.',
        instructions: 'Own LinkedIn.',
        tools: ['start_task'],
        tasks: ['linkedin-posts'],
      }
      const [b] = await db
        .insert(schema.bots)
        .values({ ...base, handle: 'ledger', name: 'Ledger', browserProfile: 'linkedin-mariana' })
        .returning()
      ledger = b!.id
      await db.insert(schema.bots).values({ ...base, handle: 'quill', name: 'Quill' })
      await db
        .insert(schema.bots)
        .values({ ...base, handle: 'scout', name: 'Scout', browserProfile: 'x-scout' })
    })

    afterAll(async () => {
      if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
      await pool?.end()
    })

    it("posts the text in the account signed in on the bot's LinkedIn profile, then lets Chrome go", async () => {
      const service = fakeService()
      const post = vi.fn<BrowserPoster>(async () => ({ externalUrl: POST }))
      const api = vi.fn<Publisher>()

      const result = await linkedinAccountPublisher({ db, service, api, post })(card('ledger'))

      expect(result).toEqual({ externalUrl: POST })
      expect(post).toHaveBeenCalledWith({
        endpoint: 'http://10.0.0.2:9222',
        text: 'Cortamos o deploy.\n\nVocê mede o seu?\n\n#devops #agentes',
        files: [],
      })
      expect(service.calls).toEqual([`start ${ledger} agent linkedin-mariana`, 'stop'])
      expect(api).not.toHaveBeenCalled()
    })

    it('posts through the API when the bot has no LinkedIn browser profile', async () => {
      const post = vi.fn<BrowserPoster>()
      const api = vi.fn<Publisher>(async () => ({ externalUrl: POST }))

      for (const agent of ['quill', 'scout', 'linkedin']) {
        await linkedinAccountPublisher({ db, service: fakeService(), api, post })(card(agent))
      }

      expect(api).toHaveBeenCalledTimes(3)
      expect(post).not.toHaveBeenCalled()
    })

    it('never posts on the personal profile of the API once the project has a company page', async () => {
      const api = vi.fn<Publisher>()
      const ofProject = eq(schema.projects.id, project)
      await db.update(schema.projects).set({ linkedinPage: '42' }).where(ofProject)
      let error: unknown
      try {
        error = await linkedinAccountPublisher({ db, service: fakeService(), api })(
          card('releases'),
        ).catch((e: unknown) => e)
      } finally {
        await db.update(schema.projects).set({ linkedinPage: null }).where(ofProject)
      }

      expect(error).toBeInstanceOf(PublishError)
      expect(error).toMatchObject({ created: false, retryable: false })
      expect((error as Error).message).toContain('company page')
      expect(api).not.toHaveBeenCalled()
    })

    it("never falls back to the API account when the bot's profile is signed out", async () => {
      const api = vi.fn<Publisher>()
      const publish = linkedinAccountPublisher({
        db,
        service: fakeService({ signedIn: false }),
        api,
        post: vi.fn<BrowserPoster>(),
      })

      const error = await publish(card('ledger')).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(PublishError)
      expect(error).toMatchObject({ created: false, retryable: false })
      expect((error as Error).message).toContain('linkedin-mariana')
      expect(api).not.toHaveBeenCalled()
    })

    it('refuses when the instance has no browser for the bots, rather than post elsewhere', async () => {
      const api = vi.fn<Publisher>()
      const error = await linkedinAccountPublisher({ db, service: null, api })(
        card('ledger'),
      ).catch((e: unknown) => e)

      expect(error).toMatchObject({ created: false, retryable: false })
      expect(api).not.toHaveBeenCalled()
    })

    it('tries again in two minutes when Chrome is busy with another bot, with nothing posted', async () => {
      const now = new Date('2026-12-22T13:00:00Z')
      const post = vi.fn<BrowserPoster>()
      const error = await linkedinAccountPublisher({
        db,
        service: fakeService({ busy: true }),
        api: vi.fn<Publisher>(),
        post,
        now: () => now,
      })(card('ledger')).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(PublishLaterError)
      expect(error instanceof PublishLaterError && error.at).toEqual(
        new Date(now.getTime() + 2 * 60_000),
      )
      expect(post).not.toHaveBeenCalled()
    })

    it("attaches the card's images to the post, in the card's order", async () => {
      const post = vi.fn<BrowserPoster>(async () => ({ externalUrl: POST }))
      const media = [
        { url: '/api/images/a', alt: 'Slide 1' },
        { url: '/api/images/b', alt: 'Slide 2' },
      ]

      await linkedinAccountPublisher({
        db,
        service: fakeService(),
        api: vi.fn<Publisher>(),
        post,
        load,
      })(card('ledger', { media }))

      expect(post.mock.calls[0]![0].files.map((f) => f.buffer.toString())).toEqual([
        '/api/images/a',
        '/api/images/b',
      ])
    })

    it("attaches the card's video to the post", async () => {
      const post = vi.fn<BrowserPoster>(async () => ({ externalUrl: POST }))

      await linkedinAccountPublisher({
        db,
        service: fakeService(),
        api: vi.fn<Publisher>(),
        post,
        load,
      })(card('ledger', { media: [{ url: VIDEO, alt: 'Demo' }] }))

      expect(post.mock.calls[0]![0].files).toEqual([
        { name: 'demo.mp4', mimeType: 'video/mp4', buffer: Buffer.from(VIDEO) },
      ])
    })

    it('refuses a video together with images, which LinkedIn does not take, before Chrome starts', async () => {
      const service = fakeService()
      const error = await linkedinAccountPublisher({
        db,
        service,
        api: vi.fn<Publisher>(),
        post: vi.fn<BrowserPoster>(),
        load,
      })(
        card('ledger', {
          media: [
            { url: VIDEO, alt: 'Demo' },
            { url: '/api/images/a', alt: 'Slide' },
          ],
        }),
      ).catch((e: unknown) => e)

      expect(error).toMatchObject({ created: false, retryable: false })
      expect(service.calls).toEqual([])
    })

    it('refuses a file the browser cannot carry (over 50 MB), with nothing posted', async () => {
      const service = fakeService()
      const big = async (): Promise<MediaFile> => ({
        name: 'long.mp4',
        mimeType: 'video/mp4',
        buffer: Buffer.alloc(51 * 1024 * 1024),
      })
      const error = await linkedinAccountPublisher({
        db,
        service,
        api: vi.fn<Publisher>(),
        post: vi.fn<BrowserPoster>(),
        load: big,
      })(card('ledger', { media: [{ url: VIDEO, alt: 'Demo' }] })).catch((e: unknown) => e)

      expect(error).toMatchObject({ created: false, retryable: false })
      expect((error as Error).message).toContain('50 MB')
      expect(service.calls).toEqual([])
    })

    it('refuses when a file of the card cannot be read, with nothing posted', async () => {
      const error = await linkedinAccountPublisher({
        db,
        service: fakeService(),
        api: vi.fn<Publisher>(),
        post: vi.fn<BrowserPoster>(),
        load: async () => {
          throw new Error('The image a is not in the library')
        },
      })(card('ledger', { media: [{ url: '/api/images/a', alt: 'Slide' }] })).catch(
        (e: unknown) => e,
      )

      expect(error).toMatchObject({ created: false })
      expect((error as Error).message).toContain('not in the library')
    })

    it('tells nothing was posted only when the browser stopped before pressing Post', async () => {
      const service = fakeService()
      const before = await linkedinAccountPublisher({
        db,
        service,
        api: vi.fn<Publisher>(),
        post: async () => {
          throw new NothingPostedError('LinkedIn asked to sign in')
        },
      })(card('ledger')).catch((e: unknown) => e)
      const after = await linkedinAccountPublisher({
        db,
        service: fakeService(),
        api: vi.fn<Publisher>(),
        post: async () => {
          throw new Error('No "View post" link after 30 s')
        },
      })(card('ledger')).catch((e: unknown) => e)

      expect(before).toMatchObject({ created: false })
      expect(after).toMatchObject({ created: 'unknown' })
      expect(service.calls.at(-1)).toBe('stop')
    })

    it("posts on the project's LinkedIn company page when it has one", async () => {
      await db
        .update(schema.projects)
        .set({ linkedinPage: '144213261' })
        .where(eq(schema.projects.id, project))
      const post = vi.fn<BrowserPoster>(async () => ({ externalUrl: POST }))
      try {
        await linkedinAccountPublisher({
          db,
          service: fakeService(),
          api: vi.fn<Publisher>(),
          post,
        })(card('ledger'))
      } finally {
        await db
          .update(schema.projects)
          .set({ linkedinPage: null })
          .where(eq(schema.projects.id, project))
      }

      expect(post.mock.calls[0]![0].page).toBe('144213261')
    })
  },
)
