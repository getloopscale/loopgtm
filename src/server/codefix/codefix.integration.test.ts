import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { CodeFixError, queueCodeFix } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('asking for a fix from a project', () => {
  let pool: pg.Pool
  let db: Database
  let a: string
  let b: string
  let findingOfB: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const rows = await db
      .insert(schema.projects)
      .values([
        { name: 'Fix A', siteUrl: `https://fix-a-${Date.now()}.example/` },
        { name: 'Fix B', siteUrl: `https://fix-b-${Date.now()}.example/` },
      ])
      .returning()
    a = rows[0]!.id
    b = rows[1]!.id
    const [run] = await db.insert(schema.auditRuns).values({ projectId: b }).returning()
    const [finding] = await db
      .insert(schema.auditFindings)
      .values({
        runId: run!.id,
        pageUrl: 'https://fix-b.example/',
        kind: 'long_title',
        detail: 'The title has 80 characters.',
        fix: 'Shorten the title.',
      })
      .returning()
    findingOfB = finding!.id
  })

  afterAll(async () => {
    for (const id of [a, b])
      if (id) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('refuses a finding of another project, so an editor of one cannot reach the other', async () => {
    const queued: string[] = []
    await expect(
      queueCodeFix(db, { source: 'audit', sourceId: findingOfB, projectId: a }, (id) => {
        queued.push(id)
      }),
    ).rejects.toBeInstanceOf(CodeFixError)
    expect(queued).toEqual([])
  })

  it("queues the fix when the finding is the project's own", async () => {
    const queued: string[] = []
    const row = await queueCodeFix(
      db,
      { source: 'audit', sourceId: findingOfB, projectId: b },
      (id) => {
        queued.push(id)
      },
    )
    expect(row.projectId).toBe(b)
    expect(queued).toEqual([row.id])
  })
})
