import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { PublishError, PublishLaterError } from './publish'
import {
  addDraft,
  addOwnPost,
  approveForAutopilot,
  calendarItems,
  markOwnPostPosted,
  overdueCards,
  decideDraft,
  listQueue,
  publishDraft,
  rescheduleDraft,
} from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the approval queue in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  const queued: { draftId: string; version: number; at: Date }[] = []
  const enqueue = (draftId: string, version: number, at: Date) => {
    queued.push({ draftId, version, at })
  }
  const published: string[] = []
  const ok = async (card: { id: string }) => {
    published.push(card.id)
    return { externalUrl: `https://x.com/i/${card.id}` }
  }
  const card = (over: Partial<Parameters<typeof addDraft>[1]> = {}) =>
    addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Hello', ...over })
  const statusOf = async (id: string) =>
    (await db.select().from(schema.drafts).where(eq(schema.drafts.id, id)))[0]!

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'queue test', siteUrl: `https://queue-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('publishes the blog cards of a project on autopilot, and leaves its social cards waiting', async () => {
    const article = await card({ agent: 'talon', channel: 'blog', title: 'An article' })
    const post = await card({ agent: 'talon', channel: 'x' })
    await db
      .update(schema.projects)
      .set({ autopilot: true })
      .where(eq(schema.projects.id, projectId))
    try {
      await approveForAutopilot(db, enqueue)
    } finally {
      await db
        .update(schema.projects)
        .set({ autopilot: false })
        .where(eq(schema.projects.id, projectId))
    }
    expect(await statusOf(article.id)).toMatchObject({
      status: 'approved',
      approvedBy: 'autopilot:talon',
    })
    // The sweep covers every project on autopilot, and other test files run at the same time may
    // have one: look for this project's card instead of the last one queued (#14).
    expect(queued).toContainEqual(expect.objectContaining({ draftId: article.id, version: 1 }))
    expect(await statusOf(post.id)).toMatchObject({ status: 'draft', approvedBy: null })
  })

  it('leaves the blog cards of a project off autopilot waiting for the owner', async () => {
    const article = await card({ agent: 'talon', channel: 'blog', title: 'Another article' })
    await approveForAutopilot(db, enqueue)
    expect(await statusOf(article.id)).toMatchObject({ status: 'draft' })
  })

  it('keeps a new card waiting, and publishes it only after the owner approves it', async () => {
    const draft = await card()
    expect(draft.status).toBe('draft')
    expect(await publishDraft(db, draft.id, 1, ok)).toMatchObject({ state: 'refused' })
    expect(published).not.toContain(draft.id)

    await decideDraft(db, enqueue, draft.id, { action: 'approve' })
    expect(queued.at(-1)).toMatchObject({ draftId: draft.id, version: 1 })
    expect(await publishDraft(db, draft.id, 1, ok)).toMatchObject({ state: 'published' })
    expect(await statusOf(draft.id)).toMatchObject({
      status: 'published',
      approvedBy: 'owner',
      externalUrl: `https://x.com/i/${draft.id}`,
    })
    // A second job for the same card does nothing.
    expect(await publishDraft(db, draft.id, 1, ok)).toMatchObject({ state: 'refused' })
  })

  it('never publishes a card skipped while its job waited, and keeps the reason', async () => {
    const draft = await card()
    await decideDraft(db, enqueue, draft.id, { action: 'skip', reason: 'Off brand' })
    expect(await publishDraft(db, draft.id, 1, ok)).toMatchObject({ state: 'refused' })
    expect(await statusOf(draft.id)).toMatchObject({ status: 'skipped', skipReason: 'Off brand' })
  })

  it('publishes the edited text, and ignores a job queued for an older version', async () => {
    const draft = await card()
    await decideDraft(db, enqueue, draft.id, { action: 'edit', body: 'Edited' })
    await decideDraft(db, enqueue, draft.id, { action: 'approve' })
    expect(await publishDraft(db, draft.id, 1, ok)).toMatchObject({ state: 'skipped' })
    let body = ''
    await publishDraft(db, draft.id, 2, async (c) => {
      body = c.body
      return { externalUrl: 'https://x.com/i/edited' }
    })
    expect(body).toBe('Edited')
  })

  it('keeps a new card waiting for the owner even when its agent runs on a schedule', async () => {
    await db.insert(schema.automationRules).values({
      projectId,
      agent: 'linkedin',
      channel: 'linkedin',
      schedule: '0 9 * * *',
    })
    const before = queued.length
    const draft = await card({ agent: 'linkedin', channel: 'linkedin' })
    expect(draft.status).toBe('draft')
    expect(draft.approvedBy).toBeNull()
    expect(queued.length).toBe(before)
  })

  it('retries once when nothing was created, and asks for a check when it may have been', async () => {
    const refused = await card()
    await decideDraft(db, enqueue, refused.id, { action: 'approve' })
    const refuse = async () => {
      throw new PublishError('rate limited', { created: false })
    }
    expect(await publishDraft(db, refused.id, 1, refuse)).toEqual({ state: 'retry' })
    expect(await publishDraft(db, refused.id, 1, refuse)).toMatchObject({ state: 'failed' })

    const unknown = await card()
    await decideDraft(db, enqueue, unknown.id, { action: 'approve' })
    await publishDraft(db, unknown.id, 1, async () => {
      throw new Error('socket hang up')
    })
    expect(await statusOf(unknown.id)).toMatchObject({
      status: 'needs_check',
      error: 'socket hang up',
    })
  })

  it('moves a card the platform asked to hold to the time it gave, without using up an attempt', async () => {
    const paced = await card()
    await decideDraft(db, enqueue, paced.id, { action: 'approve' })
    const at = new Date(Date.now() + 10 * 60_000)

    const outcome = await publishDraft(db, paced.id, 1, async () => {
      throw new PublishLaterError('the last reply went out 2 minutes ago', at)
    })

    expect(outcome).toEqual({ state: 'later', at })
    expect(await statusOf(paced.id)).toMatchObject({
      status: 'scheduled',
      scheduledFor: at,
      publishAttempts: 0,
      error: 'the last reply went out 2 minutes ago',
    })
  })

  it('fails a card whose text does not fit its channel before calling the platform', async () => {
    const long = await card({ body: 'a'.repeat(281) })
    await decideDraft(db, enqueue, long.id, { action: 'approve' })
    const before = published.length
    expect(await publishDraft(db, long.id, 1, ok)).toEqual({
      state: 'failed',
      reason:
        'The text does not fit x: Post 1 of the X thread has 281 of 280 characters, as X counts them',
    })
    expect(published.length).toBe(before)
    expect(await statusOf(long.id)).toMatchObject({ status: 'failed', publishAttempts: 0 })
  })

  it('publishes links to the site tagged with the channel, and keeps the card text as written', async () => {
    const site = (
      await db.select().from(schema.projects).where(eq(schema.projects.id, projectId))
    )[0]!.siteUrl
    const draft = await card({ body: `Try ${site}pricing` })
    await decideDraft(db, enqueue, draft.id, { action: 'approve' })
    let body = ''
    await publishDraft(db, draft.id, 1, async (c) => {
      body = c.body
      return { externalUrl: 'https://x.com/i/tagged' }
    })
    expect(body).toBe(
      `Try ${site}pricing?utm_source=x&utm_medium=social&utm_campaign=loopgtm&utm_content=${draft.id}`,
    )
    expect((await statusOf(draft.id)).body).toBe(`Try ${site}pricing`)
  })

  it('checks the length of the tagged text, which is the text the platform gets', async () => {
    const site = (
      await db.select().from(schema.projects).where(eq(schema.projects.id, projectId))
    )[0]!.siteUrl
    const link = `${site}pricing`
    const draft = await card({
      agent: 'owner',
      channel: 'linkedin',
      body: `${'a'.repeat(3000 - link.length - 1)} ${link}`,
    })
    await decideDraft(db, enqueue, draft.id, { action: 'approve' })
    expect(await publishDraft(db, draft.id, 1, ok)).toMatchObject({ state: 'failed' })
  })

  it('spreads cards approved together over their channel, and takes turns on the same channel', async () => {
    const now = new Date('2030-01-01T12:00:00Z')
    const cards = await Promise.all([1, 2, 3].map(() => card({ channel: 'slots', agent: 'slots' })))
    const rows = await Promise.all(
      cards.map((c) => decideDraft(db, enqueue, c.id, { action: 'approve' }, now)),
    )
    const times = rows.map((r) => (r!.status === 'approved' ? now : r!.scheduledFor!).getTime())
    expect(times.sort()).toEqual([0, 4, 8].map((h) => now.getTime() + h * 3_600_000))
    const late = rows.find((r) => r!.status === 'scheduled')!
    expect(queued.find((q) => q.draftId === late.id)?.at).toEqual(late.scheduledFor)
  })

  it('publishes again under a new version once the owner says the post did not go out', async () => {
    const unsure = await card()
    await decideDraft(db, enqueue, unsure.id, { action: 'approve' })
    await publishDraft(db, unsure.id, 1, async () => {
      throw new Error('socket hang up')
    })
    const row = await decideDraft(db, enqueue, unsure.id, { action: 'confirm-not-published' })
    expect(row).toMatchObject({ status: 'approved', version: 2, error: null })
    expect(queued.at(-1)).toMatchObject({ draftId: unsure.id, version: 2 })
    // The job queued for version 1 finds a newer card and leaves it alone.
    expect(await publishDraft(db, unsure.id, 1, ok)).toMatchObject({ state: 'skipped' })
    expect(await publishDraft(db, unsure.id, 2, ok)).toMatchObject({ state: 'published' })
  })

  it('keeps the address of a post the owner found on the channel, and queues nothing', async () => {
    const unsure = await card()
    await decideDraft(db, enqueue, unsure.id, { action: 'approve' })
    await publishDraft(db, unsure.id, 1, async () => {
      throw new Error('socket hang up')
    })
    const before = queued.length
    const row = await decideDraft(db, enqueue, unsure.id, {
      action: 'confirm-published',
      url: 'https://x.com/getloopscale/status/9',
    })
    expect(row).toMatchObject({
      status: 'published',
      externalUrl: 'https://x.com/getloopscale/status/9',
      error: null,
    })
    expect(row!.publishedAt).toBeInstanceOf(Date)
    expect(queued.length).toBe(before)
  })

  it('moves a scheduled card: the new time gets a publish job, the old one does nothing', async () => {
    const first = new Date(Date.now() + 3600_000)
    const draft = await card({ scheduledFor: first })
    await decideDraft(db, enqueue, draft.id, { action: 'approve' })
    expect(queued.at(-1)).toMatchObject({ draftId: draft.id, version: 1, at: first })

    const second = new Date(Date.now() + 7200_000)
    await rescheduleDraft(db, enqueue, draft.id, second)
    expect(queued.at(-1)).toMatchObject({ draftId: draft.id, version: 2, at: second })
    expect(await publishDraft(db, draft.id, 1, ok)).toMatchObject({ state: 'skipped' })
    expect(await statusOf(draft.id)).toMatchObject({ status: 'scheduled', scheduledFor: second })
  })

  it('lists the scheduled and published cards of a period by day and channel', async () => {
    const day = new Date(Date.now() + 5 * 86_400_000)
    const scheduled = await card({ channel: 'linkedin', agent: 'linkedin-x', scheduledFor: day })
    const items = await calendarItems(
      db,
      new Date(day.getTime() - 3600_000),
      new Date(day.getTime() + 3600_000),
    )
    expect(items.map((i) => [i.id, i.channel, i.status])).toEqual([
      [scheduled.id, 'linkedin', 'draft'],
    ])
    expect(items[0]!.at.toISOString()).toBe(day.toISOString())
  })
  it('lists a blog card with the slug of its article and the address of its site', async () => {
    const blog = await card({ channel: 'blog', agent: 'writer', body: 'An article' })
    await db.insert(schema.articles).values({
      projectId,
      topic: 'How to build an agent',
      state: 'ready',
      slug: 'how-to-build-an-agent',
      draftId: blog.id,
    })
    const other = await card({ body: 'A post' })

    const rows = await listQueue(db, new Date(0))

    const blogRow = rows.find((r) => r.draft.id === blog.id)!
    expect(blogRow.articleSlug).toBe('how-to-build-an-agent')
    expect(blogRow.siteUrl).toMatch(/^https:\/\/queue-\d+\.example\/$/)
    expect(rows.find((r) => r.draft.id === other.id)!.articleSlug).toBeNull()
  })
  it('shows a post the owner makes by hand on the calendar, and never lists it for publishing', async () => {
    const past = new Date(Date.now() - 3_600_000)
    const planned = await addOwnPost(db, {
      projectId,
      channel: 'medium',
      account: 'personal profile',
      body: 'An article',
      at: past,
    })

    const due = await overdueCards(db)
    const shown = await calendarItems(db, new Date(past.getTime() - 60_000), new Date())

    expect(due.map((c) => c.id)).not.toContain(planned.id)
    expect(shown.find((i) => i.id === planned.id)).toMatchObject({
      status: 'planned',
      agent: 'owner',
    })
  })

  it('records the address and time of a planned post once it went out by hand', async () => {
    const at = new Date('2027-01-06T13:00:00Z')
    const planned = await addOwnPost(db, {
      projectId,
      channel: 'x',
      account: 'personal profile',
      body: 'A hook',
      at,
    })

    const posted = await markOwnPostPosted(db, projectId, planned.id, {
      url: 'https://x.com/someone/status/1',
      at,
    })

    expect(posted).toMatchObject({
      status: 'posted',
      externalUrl: 'https://x.com/someone/status/1',
    })
    expect(posted!.publishedAt).toEqual(at)
  })
})
