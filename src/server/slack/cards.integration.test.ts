import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { addDraft } from '../queue/store'
import { cardsToRemind, cardsToSend, deliverSlackCard, REMIND_AFTER_MS } from './cards'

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
