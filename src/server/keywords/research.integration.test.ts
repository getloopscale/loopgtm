import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { researchKeywords, type KeywordSources } from './research'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('keyword research against the crawled pages in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  const siteUrl = `https://keywords-${Date.now()}.example/`

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Keywords', siteUrl, language: 'pt-BR' })
      .returning()
    projectId = project!.id
    await db.insert(schema.pages).values([
      {
        projectId,
        url: `${siteUrl}sandbox/`,
        status: 200,
        title: 'Sandbox para agentes',
        headings: [],
        text: '',
        contentHash: 'test',
      },
      {
        projectId,
        url: `${siteUrl}memoria/`,
        status: 404,
        title: 'Memória para agentes',
        headings: [],
        text: '',
        contentHash: 'test',
      },
    ])
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('plans in the language of the project and marks gaps against the pages that answered', async () => {
    const sources: KeywordSources = {
      ideas: vi.fn(async () => [
        { keyword: 'sandbox agentes', monthlySearches: 50, competition: 'LOW' as const },
        { keyword: 'memória agentes', monthlySearches: 40, competition: null },
      ]),
      queries: vi.fn(async () => [{ query: 'loopscale', clicks: 2, impressions: 9, position: 1 }]),
    }

    const result = await researchKeywords(db, projectId, { keywords: ['agentes'] }, sources)

    expect(sources.ideas).toHaveBeenCalledWith('pt-BR', { keywords: ['agentes'] })
    expect(sources.queries).toHaveBeenCalledWith(siteUrl)
    expect(result.keywords.map((k) => [k.keyword, k.page, k.gap])).toEqual([
      ['sandbox agentes', `${siteUrl}sandbox/`, false],
      ['memória agentes', null, true],
    ])
    expect(result.gaps).toBe(1)
    expect(result.currentQueries).toEqual([
      { query: 'loopscale', clicks: 2, impressions: 9, position: 1 },
    ])
  })

  it('still lists the ideas when no Search Console property covers the site', async () => {
    const result = await researchKeywords(
      db,
      projectId,
      { keywords: ['agentes'] },
      {
        ideas: async () => [{ keyword: 'agentes ia', monthlySearches: 10, competition: null }],
        queries: async () => 'no_property',
      },
    )
    expect(result.searchConsole).toBe('no_property')
    expect(result.keywords).toHaveLength(1)
  })
})
