import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { addDraft } from '../queue/store'
import { CARD_DELIVERY_JOB, deliverCard, queueNewCards, type CardToSend } from './cards'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('sending new queue cards to Telegram', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Telegram cards', siteUrl: `https://tg-cards-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  describe('through the outbox', () => {
    type Queued = { name: string; input: { cardId: string }; idempotencyKey: string }
    const queue = () => {
      const jobs: Queued[] = []
      return { jobs, enqueue: async (job: Queued) => void jobs.push(job) }
    }
    const sentAt = async (id: string) =>
      (await db.select().from(schema.drafts).where(eq(schema.drafts.id, id)))[0]!.telegramSentAt

    it('queues each waiting card under a key of its version, and marks nothing before the send', async () => {
      const card = await addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Post four' })
      const { jobs, enqueue } = queue()
      await queueNewCards(db, enqueue)
      const ours = jobs.filter((j) => j.input.cardId === card.id)
      expect(ours).toEqual([
        expect.objectContaining({
          name: CARD_DELIVERY_JOB,
          idempotencyKey: `telegram-card:${card.id}:1`,
        }),
      ])
      expect(await sentAt(card.id)).toBeNull()
    })

    it('leaves a card whose send failed unmarked, for the queue to try again', async () => {
      const card = await addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Post five' })
      await expect(
        deliverCard(db, card.id, async () => {
          throw new Error('Telegram is down')
        }),
      ).rejects.toThrow(/Telegram is down/)
      expect(await sentAt(card.id)).toBeNull()
      const { jobs, enqueue } = queue()
      await queueNewCards(db, enqueue)
      expect(jobs.map((j) => j.input.cardId)).toContain(card.id)
    })

    it('marks a card once Telegram took it, and queues it no more', async () => {
      const card = await addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Post six' })
      const sent: CardToSend[] = []
      await deliverCard(db, card.id, async (c) => void sent.push(c))
      expect(sent.map((c) => c.id)).toEqual([card.id])
      expect(await sentAt(card.id)).not.toBeNull()
      const { jobs, enqueue } = queue()
      await queueNewCards(db, enqueue)
      expect(jobs.map((j) => j.input.cardId)).not.toContain(card.id)
    })

    it('sends nothing for a card decided while its job waited', async () => {
      const card = await addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Post seven' })
      await db.update(schema.drafts).set({ status: 'skipped' }).where(eq(schema.drafts.id, card.id))
      const sent: CardToSend[] = []
      await deliverCard(db, card.id, async (c) => void sent.push(c))
      expect(sent).toEqual([])
    })
  })
})
