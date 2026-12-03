import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import * as schema from '../db/schema'
import { checkCitations } from './citations'
import { generateMarkdown } from './generate'
import { sourcePack } from './sources'
import { writeDocument } from './writer'

/**
 * Writes the product document of getloopscale.com on the owner's ChatGPT subscription. It spends the
 * subscription and needs the crawl in Postgres, so it runs only with LOOPGTM_LIVE=1.
 */
const live = process.env.LOOPGTM_LIVE === '1' && Boolean(process.env.DATABASE_URL)

describe.skipIf(!live)('the strategy writer on the real site and model', () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  afterAll(() => pool.end())

  it('writes a product document whose every claim cites a crawled page', async () => {
    const db = drizzle(pool, { schema })
    const [project] = await db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.siteUrl, 'https://www.getloopscale.com/'))
    expect(project, 'crawl getloopscale.com first').toBeDefined()
    const pages = await db
      .select()
      .from(schema.pages)
      .where(eq(schema.pages.projectId, project!.id))
    const pack = sourcePack({ pages })
    const doc = await writeDocument({
      kind: 'product',
      pack,
      generate: (prompt) => generateMarkdown(prompt, project!.id),
    })

    const raw = doc.content.replace(/\[\[([PSD]\d+)\]\]\([^)]*\)/g, '[$1]')
    expect(checkCitations(raw, new Set(pack.sources.map((s) => s.ref)))).toEqual([])
    expect(doc.sources.length).toBeGreaterThan(0)
    console.info(
      `model=${doc.model} cost=${doc.cost} sources=${doc.sources.length}\n${doc.content}`,
    )
  }, 300_000)
})
