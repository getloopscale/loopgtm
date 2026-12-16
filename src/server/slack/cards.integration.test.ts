import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { addDraft } from '../queue/store'
import { cardAccount } from '../social/accounts'
import {
  announceArticle,
  articlesToAnnounce,
  cardsToRefresh,
  cardsToRemind,
  cardsToSend,
  deliverSlackCard,
  refreshSlackCard,
  REMIND_AFTER_MS,
  type CardTarget,
} from './cards'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the social cards the owner reads in Slack', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  const teamId = `T${Date.now()}`
  const live = async () => true

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({
        name: 'Acme',
        siteUrl: `https://slack-cards-${Date.now()}.example/`,
        autopilot: true,
      })
      .returning()
    projectId = project!.id
    await db
      .insert(schema.slackWorkspaces)
      .values({ teamId, projectId, name: 'acme', botUserId: 'UBOT' })
    await db.insert(schema.bots).values({
      projectId,
      handle: 'luis',
      name: 'Luis',
      stage: 'strategy',
      role: 'CMO',
      voice: 'Plain.',
      instructions: 'Run the team.',
      tools: ['pending_cards'],
      tasks: [],
    })
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

  it('picks a waiting X card of a project on autopilot, and never a blog card', async () => {
    const post = await addDraft(db, { projectId, agent: 'talon', channel: 'x', body: 'Hi' })
    const article = await addDraft(db, { projectId, agent: 'talon', channel: 'blog', body: 'A' })

    const picked = ids(await cardsToSend(db, live))

    expect(picked).toContain(post.id)
    expect(picked).not.toContain(article.id)
  })

  it('holds a summary until its article answers on the site', async () => {
    const summary = await addDraft(db, {
      projectId,
      agent: 'talon',
      channel: 'x',
      body: 'Read it',
      payload: { article: 'https://acme.example/blog/a/' },
    })

    expect(ids(await cardsToSend(db, async () => false))).not.toContain(summary.id)
    expect(ids(await cardsToSend(db, live))).toContain(summary.id)
  })

  it('sends a card once, signed by the lead bot, and reminds once after the wait', async () => {
    const post = await addDraft(db, { projectId, agent: 'talon', channel: 'linkedin', body: 'Hi' })
    const sent: { teamId: string; sender: string; cardId: string }[] = []
    const send = async (target: { teamId: string }, card: { id: string }, sender: string) => {
      sent.push({ teamId: target.teamId, sender, cardId: card.id })
      return { channelId: 'D1', ts: '1.1' }
    }

    expect(await deliverSlackCard(db, { cardId: post.id, reminder: false }, send)).toBe('sent')
    expect(await deliverSlackCard(db, { cardId: post.id, reminder: false }, send)).toBe(
      'not_waiting',
    )
    expect(sent).toEqual([{ teamId, sender: 'Luis', cardId: post.id }])
    expect(ids(await cardsToSend(db, live))).not.toContain(post.id)
    expect(ids(await cardsToRemind(db))).not.toContain(post.id)

    const later = new Date(Date.now() + REMIND_AFTER_MS + 60_000)
    expect(ids(await cardsToRemind(db, later))).toContain(post.id)
    expect(await deliverSlackCard(db, { cardId: post.id, reminder: true }, send)).toBe('sent')
    expect(ids(await cardsToRemind(db, later))).not.toContain(post.id)
  })

  const publishIn = (publishChannelId: string | null) =>
    db
      .update(schema.slackWorkspaces)
      .set({ publishChannelId })
      .where(eq(schema.slackWorkspaces.teamId, teamId))
  const decide = (id: string, set: Partial<typeof schema.drafts.$inferInsert>) =>
    db.update(schema.drafts).set(set).where(eq(schema.drafts.id, id))

  /** Sends a card and returns where it went. */
  async function sendCard(cardId: string, reminder = false) {
    const targets: CardTarget[] = []
    await deliverSlackCard(db, { cardId, reminder }, async (target) => {
      targets.push(target)
      return { channelId: target.channelId ?? 'D1', ts: '42.1' }
    })
    return targets[0]
  }

  it('sends posts to the publishing channel, and what changes the project to direct messages', async () => {
    const post = await addDraft(db, { projectId, agent: 'talon', channel: 'x', body: 'Hi' })
    const action = await addDraft(db, {
      projectId,
      agent: 'atlas',
      channel: 'meeting',
      body: 'Do it',
    })
    await publishIn('CPUB')
    try {
      expect((await sendCard(post.id))?.channelId).toBe('CPUB')
      expect((await sendCard(action.id))?.channelId).toBeNull()
    } finally {
      await publishIn(null)
    }
  })

  it('reminds under the card it sent, instead of showing the post twice', async () => {
    const post = await addDraft(db, { projectId, agent: 'talon', channel: 'x', body: 'Hi' })
    expect((await sendCard(post.id))?.under).toBeNull()
    expect((await sendCard(post.id, true))?.under).toEqual({ channelId: 'D1', ts: '42.1' })
  })

  it('updates the message once the card is decided, with the link of the post and no buttons', async () => {
    const post = await addDraft(db, { projectId, agent: 'talon', channel: 'x', body: 'Hello X' })
    await sendCard(post.id)
    expect(ids(await cardsToRefresh(db))).not.toContain(post.id)

    await decide(post.id, { status: 'published', externalUrl: 'https://x.com/a/status/1' })
    expect(ids(await cardsToRefresh(db))).toContain(post.id)
    const updates: { ref: unknown; message: unknown }[] = []
    const opts = { queueUrl: 'https://gtm.example/queue', account: async () => null }
    const update = async (_team: string, ref: unknown, message: unknown) => {
      updates.push({ ref, message })
    }
    expect(await refreshSlackCard(db, post.id, opts, update)).toBe('updated')
    expect(await refreshSlackCard(db, post.id, opts, update)).toBe('up_to_date')

    expect(updates).toHaveLength(1)
    expect(updates[0]!.ref).toEqual({ channelId: 'D1', ts: '42.1' })
    const text = JSON.stringify(updates[0]!.message)
    expect(text).toContain('https://x.com/a/status/1')
    expect(text).toContain('Hello X')
    expect(text).not.toContain('"button"')
    expect(ids(await cardsToRefresh(db))).not.toContain(post.id)
  })

  it('shows the new text, buttons kept, when a waiting card was edited in the queue', async () => {
    const post = await addDraft(db, { projectId, agent: 'talon', channel: 'x', body: 'Old text' })
    await sendCard(post.id)
    await decide(post.id, { body: 'New text', version: 2 })

    let text = ''
    await refreshSlackCard(
      db,
      post.id,
      { queueUrl: 'https://gtm.example/queue', account: async () => null },
      async (...a) => {
        text = JSON.stringify(a[2])
      },
    )
    expect(text).toContain('New text')
    expect(text).toContain(`card:publish:${post.id}`)
  })

  it('names the new account on a waiting card when the bot starts posting as another one', async () => {
    const bot = { projectId, stage: 'content', role: 'X', voice: 'Plain.', instructions: 'Post.' }
    await db.insert(schema.bots).values({
      ...bot,
      handle: 'poster',
      name: 'Poster',
      tools: [],
      tasks: [],
      browserProfile: 'x-someperson',
    })
    const post = await addDraft(db, { projectId, agent: 'poster', channel: 'x', body: 'Hi' })
    await sendCard(post.id)
    expect(ids(await cardsToRefresh(db))).not.toContain(post.id)

    await db
      .update(schema.bots)
      .set({ postsWithXConnection: true })
      .where(and(eq(schema.bots.projectId, projectId), eq(schema.bots.handle, 'poster')))
    expect(ids(await cardsToRefresh(db))).toContain(post.id)

    let text = ''
    const account = (card: Parameters<typeof cardAccount>[1]) =>
      cardAccount(db, card, async () => 'acme', [])
    await refreshSlackCard(
      db,
      post.id,
      { queueUrl: 'https://g.example/', account },
      async (...a) => {
        text = JSON.stringify(a[2])
      },
    )
    expect(text).toContain('Goes out from: *@acme on X*')
    expect(ids(await cardsToRefresh(db))).not.toContain(post.id)
  })

  it('announces an article once, when it is online and only with a publishing channel', async () => {
    const card = await addDraft(db, {
      projectId,
      agent: 'writer',
      channel: 'blog',
      title: 'Pilot brief',
      body: 'Text',
    })
    await decide(card.id, { status: 'published', publishedAt: new Date() })
    await db.insert(schema.articles).values({
      projectId,
      topic: 'Pilot brief',
      state: 'ready',
      slug: 'pilot-brief',
      draftId: card.id,
    })
    const mine = async (isLive: () => Promise<boolean>, now?: Date) =>
      (await articlesToAnnounce(db, isLive, now)).filter((a) => a.draftId === card.id)

    expect(await mine(live)).toEqual([])
    await publishIn('CPUB')
    try {
      expect(await mine(async () => false)).toEqual([])
      expect(await mine(live, new Date(Date.now() + 2 * 86_400_000))).toEqual([])
      const [article] = await mine(live)
      const posts: string[] = []
      await announceArticle(db, article!, async (_team, channel, message) => {
        posts.push(`${channel} ${message.text}`)
      })
      expect(posts).toHaveLength(1)
      expect(posts[0]).toMatch(/^CPUB .*Pilot brief.*\n.*\/blog\/pilot-brief\/$/s)
      expect(await mine(live)).toEqual([])
    } finally {
      await publishIn(null)
    }
  })

  it('leaves the cards of a project off autopilot alone', async () => {
    const post = await addDraft(db, { projectId, agent: 'talon', channel: 'x', body: 'Off' })
    await db
      .update(schema.projects)
      .set({ autopilot: false })
      .where(eq(schema.projects.id, projectId))
    try {
      expect(ids(await cardsToSend(db, live))).not.toContain(post.id)
    } finally {
      await db.execute(sql`update projects set autopilot = true where id = ${projectId}`)
    }
  })
})
