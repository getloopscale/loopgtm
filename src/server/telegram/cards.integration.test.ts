import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { addDraft } from '../queue/store'
import { sendNewCards, type CardToSend } from './cards'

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

  const ours = (cards: CardToSend[]) => cards.filter((c) => c.projectName === 'Telegram cards')

  it('sends each waiting card once, with its project, and never a decided one', async () => {
    const waiting = await addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Post one' })
    const decided = await addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Post two' })
    await db
      .update(schema.drafts)
      .set({ status: 'skipped' })
      .where(eq(schema.drafts.id, decided.id))

    const sent: CardToSend[] = []
    await sendNewCards(db, async (c) => void sent.push(c))
    expect(ours(sent).map((c) => c.id)).toEqual([waiting.id])
    expect(ours(sent)[0]).toMatchObject({
      body: 'Post one',
      channel: 'x',
      projectName: 'Telegram cards',
    })

    const again: CardToSend[] = []
    await sendNewCards(db, async (c) => void again.push(c))
    expect(ours(again)).toEqual([])
  })

  it('keeps a card whose send failed for the next minute, and lets the failure rise', async () => {
    const card = await addDraft(db, { projectId, agent: 'x', channel: 'x', body: 'Post three' })
    await expect(
      sendNewCards(db, async (c) => {
        if (c.id === card.id) throw new Error('Telegram is down')
      }),
    ).rejects.toThrow(/Telegram is down/)

    const retried: CardToSend[] = []
    await sendNewCards(db, async (c) => void retried.push(c))
    expect(ours(retried).map((c) => c.id)).toEqual([card.id])
  })
})
