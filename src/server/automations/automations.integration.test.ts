import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { dispatchDue, listAutomations, runAutomation, saveAutomation } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('automations in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  const ctx = { signal: new AbortController().signal, extendLease: async () => {} }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'automation test', siteUrl: `https://auto-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('refuses an unknown agent, a channel the agent does not use and a bad schedule', async () => {
    const base = { projectId, channel: 'none', schedule: '0 9 * * *', timezone: 'UTC' }
    await expect(saveAutomation(db, { ...base, agent: 'ghost' })).rejects.toThrow(/no agent/)
    await expect(saveAutomation(db, { ...base, agent: 'crawler', channel: 'x' })).rejects.toThrow(
      /does not post/,
    )
    await expect(
      saveAutomation(db, { ...base, agent: 'crawler', schedule: '*/5 * * * *' }),
    ).rejects.toThrow(/once an hour/)
  })

  it('dispatches each fire time once, and records the run with its result', async () => {
    const created = new Date('2026-12-03T08:00:00Z')
    const rule = await saveAutomation(
      db,
      { projectId, agent: 'crawler', channel: 'none', schedule: '0 9 * * *', timezone: 'UTC' },
      created,
    )
    const enqueued: string[] = []
    const enqueue = (runId: string) => {
      enqueued.push(runId)
    }
    const nine = new Date('2026-12-03T09:00:20Z')
    await dispatchDue(db, enqueue, nine)
    await dispatchDue(db, enqueue, new Date('2026-12-03T09:00:50Z'))
    const mine = (await listAutomations(db, projectId)).find((a) => a.id === rule.id)!
    expect(mine.runs).toHaveLength(1)
    expect(enqueued).toEqual([mine.runs[0]!.id])
    expect(mine.runs[0]).toMatchObject({ state: 'queued' })

    await runAutomation(db, mine.runs[0]!.id, ctx, {
      crawler: async (id) => `crawled ${id === projectId ? 'the project' : 'another'}`,
    })
    const after = (await listAutomations(db, projectId)).find((a) => a.id === rule.id)!
    expect(after.runs[0]).toMatchObject({ state: 'done', result: 'crawled the project' })
  })

  it('records a failed run with its error, and skips a disabled automation', async () => {
    const created = new Date('2026-12-03T08:00:00Z')
    const rule = await saveAutomation(
      db,
      { projectId, agent: 'strategy', channel: 'none', schedule: '0 10 * * *', timezone: 'UTC' },
      created,
    )
    const runIds: string[] = []
    await dispatchDue(db, (id) => void runIds.push(id), new Date('2026-12-03T10:00:30Z'))
    expect(runIds).toHaveLength(1)
    await runAutomation(db, runIds[0]!, ctx, {
      strategy: async () => {
        throw new Error('model unavailable')
      },
    })
    const failed = (await listAutomations(db, projectId)).find((a) => a.id === rule.id)!
    expect(failed.runs[0]).toMatchObject({ state: 'failed', error: 'model unavailable' })

    await saveAutomation(db, {
      projectId,
      agent: 'strategy',
      channel: 'none',
      schedule: '0 10 * * *',
      timezone: 'UTC',
      enabled: false,
    })
    await dispatchDue(db, () => {}, new Date('2026-12-04T10:00:30Z'))
    const disabled = (await listAutomations(db, projectId)).find((a) => a.id === rule.id)!
    expect(disabled.runs).toHaveLength(1)
  })
})
