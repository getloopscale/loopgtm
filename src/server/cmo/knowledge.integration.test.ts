import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { listProjects, pendingCards, readDocument, searchPages } from './knowledge'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('what the CMO chat reads', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'cmo test', siteUrl: `https://cmo-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    await db.insert(schema.pages).values([
      {
        projectId,
        url: 'https://cmo.example/pricing',
        status: 200,
        title: 'Pricing',
        text: 'Hobby is free. Pro costs 20 dollars per developer.',
        contentHash: 'a',
      },
      {
        projectId,
        url: 'https://cmo.example/',
        status: 200,
        title: 'Home',
        text: 'Hosting for 100% of agents',
        contentHash: 'b',
      },
    ])
    await db.insert(schema.documents).values([
      { projectId, kind: 'product', state: 'ready', content: '# Product\n\nHosts agents.' },
      { projectId, kind: 'competitors', state: 'blocked', error: 'needs a web search provider' },
    ])
    await db.insert(schema.drafts).values([
      { projectId, agent: 'x', channel: 'x', body: 'A post' },
      {
        projectId,
        agent: 'x',
        channel: 'x',
        body: 'A launch',
        status: 'scheduled',
        scheduledFor: new Date('2026-12-22T14:00:00Z'),
      },
      { projectId, agent: 'x', channel: 'x', body: 'An old post', status: 'published' },
    ])
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('lists the projects, and reads a document or says why it cannot', async () => {
    expect((await listProjects(db)).some((p) => p.id === projectId)).toBe(true)
    expect(await readDocument(db, projectId, 'product')).toContain('Hosts agents')
    expect(await readDocument(db, projectId, 'competitors')).toMatch(/blocked: needs a web search/)
    expect(await readDocument(db, projectId, 'brand-voice')).toMatch(/no brand-voice document yet/)
  })

  it('finds pages by their words, quoting around the match, and treats % as a character', async () => {
    const found = await searchPages(db, projectId, 'pro costs')
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ url: 'https://cmo.example/pricing' })
    expect(found[0]!.snippet).toContain('Pro costs 20 dollars')
    expect((await searchPages(db, projectId, '100%')).map((p) => p.url)).toEqual([
      'https://cmo.example/',
    ])
  })

  it('lists the cards waiting for the owner and those scheduled, with when each goes out', async () => {
    const mine = (await pendingCards(db)).filter((c) => c.project === 'cmo test')
    expect(mine.map((c) => [c.body, c.status, c.scheduledFor?.toISOString() ?? null])).toEqual([
      ['A post', 'draft', null],
      ['A launch', 'scheduled', '2026-12-22T14:00:00.000Z'],
    ])
  })
})
