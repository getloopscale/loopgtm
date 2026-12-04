import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { runFindCreators } from './find'
import { CampaignError } from './rules'
import { addCampaign, listCampaigns, listCreators, updateCampaign } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the outreach agent in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })
  const results = [
    {
      title: 'Ana on agents',
      url: 'https://x.com/ana_builds/status/9',
      snippet: 'I host my agents...',
    },
    { title: 'Search page', url: 'https://x.com/search?q=agents', snippet: '' },
    {
      title: 'Bruno | LinkedIn',
      url: 'https://www.linkedin.com/in/bruno-dev/',
      snippet: 'Vibe coding',
    },
  ]

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'Creators', siteUrl: `https://creators-${Date.now()}.example/` })
      .returning()
    project = row!.id
    await db.insert(schema.documents).values({
      projectId: project,
      kind: 'marketing-strategy',
      state: 'ready',
      content: '## Personas\nA developer who runs agents locally.',
    })
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it('keeps only people from the search results, each with the result it came from', async () => {
    const search = vi.fn(async () => results)
    const pick = vi.fn(async (_p: unknown, candidates: { ref: string }[]) => {
      expect(candidates.map((c) => c.ref)).toEqual(['C1', 'C2'])
      return [{ ref: 'C1', fit: 'Writes about hosting agents for developers', name: 'Ana' }]
    })
    const answer = await runFindCreators(project, ctx(), {
      queries: async () => ['hosting ai agents'],
      search,
      pick,
    })
    expect(answer).toBe('Found 2 creators in the search results and added 1 to the list.')
    expect(search).toHaveBeenCalledWith('site:x.com hosting ai agents', expect.any(Number))
    expect(search).toHaveBeenCalledWith(
      'site:linkedin.com/in hosting ai agents',
      expect.any(Number),
    )
    expect(
      (await listCreators(db, project)).map((c) => [c.platform, c.handle, c.sourceUrl]),
    ).toEqual([['x', 'ana_builds', 'https://x.com/ana_builds/status/9']])
  })

  it('does not offer a creator already on the list', async () => {
    const pick = vi.fn(async (_p: unknown, candidates: { ref: string; handle: string }[]) => {
      expect(candidates.map((c) => c.handle)).toEqual(['bruno-dev'])
      return []
    })
    await runFindCreators(project, ctx(), {
      queries: async () => ['hosting ai agents'],
      search: async () => results,
      pick,
    })
    expect(pick).toHaveBeenCalledOnce()
  })

  it('tracks a campaign from brief to paid, refusing a skipped step', async () => {
    const [creator] = await listCreators(db, project)
    const campaign = await addCampaign(db, {
      projectId: project,
      creatorId: creator!.id,
      brief: 'One post on agent hosting',
    })
    await expect(
      updateCampaign(db, project, campaign.id, { state: 'paid' }),
    ).rejects.toBeInstanceOf(CampaignError)
    await updateCampaign(db, project, campaign.id, { state: 'agreed', feeUsd: 150 })
    await updateCampaign(db, project, campaign.id, {
      state: 'published',
      postUrl: 'https://x.com/ana_builds/status/10',
    })
    await updateCampaign(db, project, campaign.id, { state: 'paid' })
    expect((await listCampaigns(db, project)).map((c) => [c.state, c.feeUsd, c.postUrl])).toEqual([
      ['paid', 150, 'https://x.com/ana_builds/status/10'],
    ])
  })

  it('keeps a campaign inside its project', async () => {
    const [campaign] = await listCampaigns(db, project)
    await expect(
      updateCampaign(db, '00000000-0000-0000-0000-000000000000', campaign!.id, {
        state: 'dropped',
      }),
    ).rejects.toThrow('does not exist')
  })
})
