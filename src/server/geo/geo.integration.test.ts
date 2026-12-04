import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import type { AnswerEngine } from './engines'
import { addPrompts, geoHistory, runGeo, saveProfile } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('GEO tracking in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  const ctx = { signal: new AbortController().signal, extendLease: async () => {} }
  const engine = (name: string, cites: string[], fail = false): AnswerEngine => ({
    name,
    label: name,
    ask: async (prompt) => {
      if (fail) throw new Error(`${name} is down`)
      return { answer: `For "${prompt}", try Render or LoopScale.`, citations: cites }
    },
  })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'LoopScale', siteUrl: `https://geo-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('asks every engine every enabled prompt, records the result and a fix for each gap', async () => {
    const site = new URL(
      (await db.select().from(schema.projects).where(eq(schema.projects.id, projectId)))[0]!
        .siteUrl,
    )
    await saveProfile(db, projectId, {
      brandTerms: ['LoopScale'],
      competitors: [{ name: 'Render', domain: 'render.com' }],
    })
    const [first] = await addPrompts(db, projectId, [
      'where to host an AI agent',
      'where to host an AI agent',
    ])
    expect(first).toBeDefined()
    const fixes: string[] = []
    const summary = await runGeo(
      projectId,
      { ...ctx, db },
      {
        engines: [
          engine('a', [`${site.origin}/pricing`, 'https://render.com/']),
          engine('b', ['https://render.com/docs']),
          engine('c', [], true),
        ],
        suggestFix: async ({ prompt, cited }) => {
          fixes.push(prompt)
          return `Publish a page that answers "${prompt}"; the answer cited ${cited.join(', ')}.`
        },
      },
    )
    expect(summary).toMatch(/1 prompt/)
    const history = await geoHistory(db, projectId)
    expect(history).toHaveLength(1)
    const byEngine = Object.fromEntries(history[0]!.answers.map((a) => [a.engine, a]))
    expect(byEngine.a).toMatchObject({
      domainCited: true,
      brandMentioned: true,
      competitorsCited: ['Render'],
      fix: null,
    })
    expect(byEngine.b).toMatchObject({ domainCited: false, competitorsCited: ['Render'] })
    expect(byEngine.b!.fix).toContain('https://render.com/docs')
    expect(byEngine.c).toMatchObject({ error: 'c is down', domainCited: null })
    // One fix per prompt and run, however many engines missed the site.
    expect(fixes).toEqual(['where to host an AI agent'])
    // Every question to an engine is a call the usage ledger counts, failed ones too.
    const calls = await db
      .select()
      .from(schema.usageEvents)
      .where(eq(schema.usageEvents.projectId, projectId))
    expect(calls.map((c) => `${c.agent} ${c.kind} ${c.provider}`).sort()).toEqual([
      'geo api a',
      'geo api b',
      'geo api c',
    ])
  })
})
