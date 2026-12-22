import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { addDraft } from '../queue/store'
import {
  articlesToCheck,
  articlesToSubmit,
  CHECK_AFTER_MS,
  checkArticleIndex,
  submitArticleIndex,
} from './articles'

const url = process.env.DATABASE_URL
const SITES = 'https://www.googleapis.com/webmasters/v3/sites'
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect'

describe.skipIf(!url)('getting a published article into Google', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  const host = `index-${Date.now()}.example`
  const siteUrl = `https://${host}/`
  const teamId = `T${Date.now()}`
  const live = async () => true

  /** A Search Console that knows the site, accepts the sitemap and answers each page's verdict. */
  function google(verdicts: Record<string, string>, calls: string[]) {
    return async (address: string | URL | Request, init?: RequestInit) => {
      const target = String(address)
      calls.push(`${init?.method ?? 'GET'} ${target}`)
      if (target === SITES) {
        return Response.json({
          siteEntry: [{ siteUrl: `sc-domain:${host}`, permissionLevel: 'siteOwner' }],
        })
      }
      if (target.startsWith(`${SITES}/`) && target.includes('/sitemaps/')) {
        return new Response(null, { status: 204 })
      }
      if (target === INSPECT) {
        const page = JSON.parse(String(init?.body)).inspectionUrl as string
        const verdict = verdicts[page] ?? 'NEUTRAL'
        return Response.json({
          inspectionResult: {
            indexStatusResult: {
              verdict,
              coverageState:
                verdict === 'PASS' ? 'Submitted and indexed' : 'URL is unknown to Google',
            },
          },
        })
      }
      return Response.json({ error: { message: `no route ${target}` } }, { status: 404 })
    }
  }

  async function publishedArticle(slug: string, publishedAt = new Date()) {
    const card = await addDraft(db, {
      projectId,
      agent: 'writer',
      channel: 'blog',
      title: `Article ${slug}`,
      body: 'Text',
    })
    await db
      .update(schema.drafts)
      .set({ status: 'published', publishedAt })
      .where(eq(schema.drafts.id, card.id))
    const [article] = await db
      .insert(schema.articles)
      .values({
        projectId,
        topic: slug,
        state: 'ready',
        slug,
        draftId: card.id,
        versions: {
          en: { title: 't', description: 'd', body: 'b', coverAlt: 'c' },
          'pt-br': { title: 't', description: 'd', body: 'b', coverAlt: 'c' },
        },
      })
      .returning()
    return article!.id
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Acme', siteUrl, autopilot: true })
      .returning()
    projectId = project!.id
    await db
      .insert(schema.slackWorkspaces)
      .values({ teamId, projectId, name: 'acme', botUserId: 'UBOT' })
  })

  afterAll(async () => {
    await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool.end()
  })

  it('submits an article only once it is online, and only once', async () => {
    const id = await publishedArticle('online-once')
    expect(await articlesToSubmit(db, async () => false)).not.toContain(id)
    expect(await articlesToSubmit(db, live)).toContain(id)

    const calls: string[] = []
    await submitArticleIndex(db, id, {
      token: async () => 'tok',
      fetch: google({}, calls),
    })

    expect(calls).toContain(
      `PUT ${SITES}/sc-domain%3A${host}/sitemaps/${encodeURIComponent(`${siteUrl}sitemap.xml`)}`,
    )
    expect(await articlesToSubmit(db, live)).not.toContain(id)
  })

  it('leaves alone an article published more than a week ago', async () => {
    const id = await publishedArticle('old', new Date(Date.now() - 8 * 86_400_000))
    expect(await articlesToSubmit(db, live)).not.toContain(id)
  })

  it('checks an article only after the waiting time has passed', async () => {
    const id = await publishedArticle('due-check')
    const submittedAt = new Date()
    await db
      .update(schema.articles)
      .set({ indexSubmittedAt: submittedAt })
      .where(eq(schema.articles.id, id))

    expect(await articlesToCheck(db, submittedAt)).not.toContain(id)
    expect(
      await articlesToCheck(db, new Date(submittedAt.getTime() + CHECK_AFTER_MS + 1000)),
    ).toContain(id)
  })

  it('tells the owner which version Google has not indexed, then never checks again', async () => {
    const id = await publishedArticle('half-indexed')
    await db
      .update(schema.articles)
      .set({ indexSubmittedAt: new Date(Date.now() - CHECK_AFTER_MS - 1000) })
      .where(eq(schema.articles.id, id))
    const told: string[] = []

    const verdicts = await checkArticleIndex(
      db,
      id,
      async (team, text) => told.push(`${team} ${text}`),
      {
        token: async () => 'tok',
        fetch: google({ [`${siteUrl}blog/half-indexed/`]: 'PASS' }, []),
      },
    )

    expect(verdicts.map((v) => v.indexed)).toEqual([true, false])
    expect(told).toHaveLength(1)
    expect(told[0]).toContain(`${teamId} "Article half-indexed" is not in Google yet`)
    expect(told[0]).toContain(`${siteUrl}pt-br/blog/half-indexed/ (URL is unknown to Google)`)
    expect(told[0]).not.toContain(`${siteUrl}blog/half-indexed/ (`)
    expect(await articlesToCheck(db)).not.toContain(id)
  })

  it('says nothing when every version is indexed', async () => {
    const id = await publishedArticle('all-indexed')
    const told: string[] = []

    await checkArticleIndex(db, id, async (_team, text) => told.push(text), {
      token: async () => 'tok',
      fetch: google(
        {
          [`${siteUrl}blog/all-indexed/`]: 'PASS',
          [`${siteUrl}pt-br/blog/all-indexed/`]: 'PASS',
        },
        [],
      ),
    })

    expect(told).toEqual([])
  })
})
