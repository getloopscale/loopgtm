import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { BrowserBusyError, type BrowserService } from '../browser/service'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { postFirstComment, type Commenter } from './linkedin-comment'

const url = process.env.DATABASE_URL
const POST = 'https://www.linkedin.com/feed/update/urn:li:share:1/'
const LINK = 'https://acme.dev/blog/deploys/'

function fakeService(signedIn = true): BrowserService & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    viewerUrl: '/computer/',
    current: async () => ({ state: 'off' as const }),
    start: async (botId, mode, profile) => {
      calls.push(`start ${botId} ${mode} ${profile}`)
      return { state: 'on' as const, botId, mode, cdpPort: 9222, startedAt: '', lastUsedAt: '' }
    },
    signedIn: async () => signedIn,
    stop: async () => {
      calls.push('stop')
    },
    touch: async () => {},
    cdpEndpoint: async () => 'http://10.0.0.2:9222',
  } as BrowserService & { calls: string[] }
}

describe.skipIf(!url)('the first comment of a LinkedIn post, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  let bot: string
  let card: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [p] = await db
      .insert(schema.projects)
      .values({ name: 'Comment', siteUrl: `https://comment-${Date.now()}.example/` })
      .returning()
    project = p!.id
    const [b] = await db
      .insert(schema.bots)
      .values({
        projectId: project,
        handle: 'ledger',
        name: 'Ledger',
        stage: 'content',
        role: 'LinkedIn',
        voice: 'Plain.',
        instructions: 'Own LinkedIn.',
        tools: ['start_task'],
        tasks: ['linkedin-posts'],
        browserProfile: 'linkedin-paulo',
      })
      .returning()
    bot = b!.id
  })

  beforeEach(async () => {
    await db.delete(schema.drafts).where(eq(schema.drafts.projectId, project))
    const [d] = await db
      .insert(schema.drafts)
      .values({
        projectId: project,
        agent: 'ledger',
        channel: 'linkedin',
        body: 'Cortamos o deploy.\n\n#devops #agentes',
        payload: { thread: ['Cortamos o deploy.'], comment: LINK },
        status: 'published',
        externalUrl: POST,
      })
      .returning()
    card = d!.id
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it("comments the link on the post in the bot's LinkedIn profile, then lets Chrome go", async () => {
    const service = fakeService()
    const comment = vi.fn<Commenter>(async () => 'posted')
    const notify = vi.fn(async () => {})

    expect(await postFirstComment(db, card, { service, comment, notify })).toBe('posted')

    expect(service.calls).toEqual([`start ${bot} agent linkedin-paulo`, 'stop'])
    expect(comment).toHaveBeenCalledWith({
      endpoint: 'http://10.0.0.2:9222',
      postUrl: POST,
      text: LINK,
    })
    expect(notify).not.toHaveBeenCalled()
    const [row] = await db.select().from(schema.drafts).where(eq(schema.drafts.id, card))
    expect(row!.payload).toMatchObject({ commentPostedAt: expect.any(String) })
  })

  it("tags a link to the project's own site with the post's channel, so a sign up from it counts", async () => {
    const site = (
      await db.select().from(schema.projects).where(eq(schema.projects.id, project))
    )[0]!
    const page = `${site.siteUrl}pt-br/#waitlist`
    await db
      .update(schema.drafts)
      .set({ payload: { thread: ['Cortamos o deploy.'], comment: `Entre na lista: ${page}` } })
      .where(eq(schema.drafts.id, card))
    const comment = vi.fn<Commenter>(async () => 'posted')

    await postFirstComment(db, card, { service: fakeService(), comment, notify: vi.fn() })

    const tagged = new URL(page)
    tagged.searchParams.append('utm_source', 'linkedin')
    tagged.searchParams.append('utm_medium', 'social')
    tagged.searchParams.append('utm_campaign', 'loopgtm')
    tagged.searchParams.append('utm_content', card)
    expect(comment).toHaveBeenCalledWith(
      expect.objectContaining({ text: `Entre na lista: ${tagged.toString()}` }),
    )
  })

  it('never comments twice on the same post', async () => {
    const comment = vi.fn<Commenter>(async () => 'posted')
    const deps = { service: fakeService(), comment, notify: vi.fn(async () => {}) }
    await postFirstComment(db, card, deps)

    expect(await postFirstComment(db, card, deps)).toBe('done before')
    expect(comment).toHaveBeenCalledTimes(1)
  })

  it('sends the owner the comment to paste when the profile is signed out of LinkedIn', async () => {
    const comment = vi.fn<Commenter>()
    const notify = vi.fn(async (_text: string) => {})

    expect(await postFirstComment(db, card, { service: fakeService(false), comment, notify })).toBe(
      'sent to the owner',
    )

    expect(comment).not.toHaveBeenCalled()
    expect(notify.mock.calls[0]![0]).toContain('linkedin-paulo')
    expect(notify.mock.calls[0]![0]).toContain(LINK)
    expect(notify.mock.calls[0]![0]).toContain(POST)
  })

  it('sends the owner the comment to paste when the bot has no LinkedIn profile', async () => {
    await db.update(schema.bots).set({ browserProfile: null }).where(eq(schema.bots.id, bot))
    const notify = vi.fn(async (_text: string) => {})
    try {
      expect(
        await postFirstComment(db, card, { service: fakeService(), comment: vi.fn(), notify }),
      ).toBe('sent to the owner')
    } finally {
      await db
        .update(schema.bots)
        .set({ browserProfile: 'linkedin-paulo' })
        .where(eq(schema.bots.id, bot))
    }
    expect(notify.mock.calls[0]![0]).toContain('linkedin-')
  })

  it('tells the owner to check the post when the browser fails, since the comment may be there', async () => {
    const service = fakeService()
    const comment = vi.fn<Commenter>(async () => {
      throw new Error('the comment box did not appear')
    })
    const notify = vi.fn(async (_text: string) => {})

    expect(await postFirstComment(db, card, { service, comment, notify })).toBe('sent to the owner')

    expect(service.calls.at(-1)).toBe('stop')
    expect(notify.mock.calls[0]![0]).toContain('the comment box did not appear')
    expect(notify.mock.calls[0]![0]).toContain(LINK)
  })

  it('waits for its turn when another bot holds Chrome', async () => {
    const service = fakeService()
    service.start = async () => {
      throw new BrowserBusyError('someone-else')
    }
    await expect(
      postFirstComment(db, card, { service, comment: vi.fn(), notify: vi.fn() }),
    ).rejects.toBeInstanceOf(BrowserBusyError)
  })
})
