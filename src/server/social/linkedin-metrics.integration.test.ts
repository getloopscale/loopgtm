import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { BrowserBusyError, type BrowserService } from '../browser/service'
import type { Database } from '../db'
import * as schema from '../db/schema'

import { readLinkedinPageMetrics, type UpdatesScraper } from './linkedin-metrics'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-14T12:00:00Z')

function fakeService(opts: { signedIn?: boolean; busy?: boolean } = {}) {
  const calls: string[] = []
  const service: BrowserService = {
    viewerUrl: '/computer/',
    current: async () => ({ state: 'off' as const }),
    start: async (botId, mode, profile) => {
      if (opts.busy) throw new BrowserBusyError('another-bot')
      calls.push(`start ${botId} ${mode} ${profile}`)
      return { state: 'on' as const, botId, mode, cdpPort: 9222, startedAt: '', lastUsedAt: '' }
    },
    signedIn: async () => opts.signedIn ?? true,
    stop: async () => {
      calls.push('stop')
    },
    touch: async () => {},
    cdpEndpoint: async () => 'http://10.0.0.2:9222',
  }
  return { service, calls }
}

const TABLE = {
  header: ['Post title', 'Impressions', 'Clicks', 'Reactions', 'Comments', 'Reposts', 'Follows'],
  rows: [
    {
      cells: ['Cortamos o deploy pela metade', '120', '9', '7', '2', '1', '3'],
      links: ['/company/144213261/admin/post-analytics/urn:li:activity:111/'],
    },
  ],
}

describe.skipIf(!url)(
  "reading the metrics of a LinkedIn page's posts from the bot's browser",
  () => {
    let pool: pg.Pool
    let db: Database
    let project: string
    let ledger: string
    let card: string

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: url })
      db = drizzle(pool, { schema })
      await migrate(db, { migrationsFolder: 'drizzle' })
      const [p] = await db
        .insert(schema.projects)
        .values({
          name: 'Page metrics',
          siteUrl: `https://page-metrics-${Date.now()}.example/`,
          linkedinPage: '144213261',
        })
        .returning()
      project = p!.id
      const [b] = await db
        .insert(schema.bots)
        .values({
          projectId: project,
          handle: 'ledger',
          name: 'Ledger',
          stage: 'content',
          role: 'LinkedIn',
          voice: 'Plain.',
          instructions: 'Own the page.',
          tools: [],
          tasks: [],
          browserProfile: 'linkedin-mariana',
        })
        .returning()
      ledger = b!.id
      const [d] = await db
        .insert(schema.drafts)
        .values({
          projectId: project,
          agent: 'ledger',
          channel: 'linkedin',
          body: 'Cortamos o deploy pela metade.\n\nE vocês?',
          status: 'published',
          externalUrl: 'https://www.linkedin.com/feed/update/urn:li:activity:111/',
          publishedAt: new Date(now.getTime() - 2 * 86_400_000),
        })
        .returning()
      card = d!.id
    })

    afterAll(async () => {
      if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
      await pool?.end()
    })

    it("stores today's counts of each published post, followers gained included, then lets Chrome go", async () => {
      const { service, calls } = fakeService()
      const scrape = vi.fn<UpdatesScraper>(async () => TABLE)

      const result = await readLinkedinPageMetrics(db, { service, scrape, now, projectId: project })

      expect(scrape).toHaveBeenCalledWith({ endpoint: 'http://10.0.0.2:9222', page: '144213261' })
      expect(calls).toEqual([`start ${ledger} agent linkedin-mariana`, 'stop'])
      const [row] = await db
        .select()
        .from(schema.postMetrics)
        .where(eq(schema.postMetrics.draftId, card))
      expect(row).toMatchObject({
        day: '2026-12-14',
        impressions: 120,
        clicks: 9,
        likes: 7,
        replies: 2,
        reposts: 1,
        followers: 3,
      })
      expect(result).toContain('1 of 1')
    })

    it('reads nothing and says why when the LinkedIn account in the profile is signed out', async () => {
      const { service, calls } = fakeService({ signedIn: false })
      const scrape = vi.fn<UpdatesScraper>()

      const result = await readLinkedinPageMetrics(db, { service, scrape, now, projectId: project })

      expect(scrape).not.toHaveBeenCalled()
      expect(calls).toEqual([])
      expect(result).toMatch(/signed out/)
    })

    it('leaves the page for the next run when the Chrome is busy', async () => {
      const { service } = fakeService({ busy: true })

      const result = await readLinkedinPageMetrics(db, {
        service,
        scrape: vi.fn(),
        now,
        projectId: project,
      })

      expect(result).toMatch(/busy/)
    })
  },
)
