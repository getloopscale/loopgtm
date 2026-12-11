import { readFileSync } from 'node:fs'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { BrandKit } from '../../shared/brand'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { BrandFontError, DEFAULT_STYLE } from '../images/brand-style'
import { activate, createVersion, storeAsset } from './store'
import { brandStyle } from './style'
import { testKit } from './test-kit'

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

const HANKEN = readFileSync(
  new URL('../../../public/fonts/hanken-grotesk-latin.woff2', import.meta.url),
)

describe.skipIf(!url)("a project's brand style", () => {
  let pool: pg.Pool
  let db: Database
  const projectIds: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://style-${name}-${Date.now()}-${Math.random()}.test/` })
      .returning()
    projectIds.push(project!.id)
    return project!.id
  }

  const storeHanken = (projectId: string) =>
    storeAsset(db, {
      projectId,
      kind: 'font',
      mimeType: 'font/woff2',
      fileName: 'hanken-grotesk-latin.woff2',
      bytes: HANKEN,
      licence: 'OFL-1.1',
    })

  async function activateKit(projectId: string, kit: BrandKit) {
    const version = await createVersion(db, {
      projectId,
      kit,
      origin: 'upload',
      author: 'owner',
      summary: 'test',
    })
    await activate(db, version.id)
  }

  /** LoopScale's test kit with its sans font pointing at one stored file. */
  const kitWithFile = (assetId: string, licence: BrandKit['fonts']['sans']['licence']) => {
    const kit = testKit()
    return {
      ...kit,
      fonts: {
        sans: {
          ...kit.fonts.sans,
          licence,
          files: [
            { assetId, format: 'woff2' as const, weight: '100 900', style: 'normal' as const },
          ],
        },
      },
    }
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    for (const id of projectIds) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('is the style from before kits for a project with no kit', async () => {
    expect(await brandStyle(db, await newProject('none'))).toBe(DEFAULT_STYLE)
  })

  it("draws the kit's stored font as outlines", async () => {
    const projectId = await newProject('font')
    const asset = await storeHanken(projectId)
    await activateKit(projectId, kitWithFile(asset.id, 'OFL-1.1'))
    const style = await brandStyle(db, projectId)
    expect(style.diagramFace.kind).toBe('outline')
    expect(style.diagram.background).toBe(testKit().colors.light.background)
  })

  it('uses the fallback for a stored font whose licence is unknown', async () => {
    const projectId = await newProject('unknown')
    const asset = await storeHanken(projectId)
    await activateKit(projectId, kitWithFile(asset.id, 'unknown'))
    expect((await brandStyle(db, projectId)).diagramFace).toEqual({
      kind: 'system',
      family: testKit().fonts.sans.fallback,
    })
  })

  it("refuses a kit that names another project's font file", async () => {
    const owner = await newProject('owner')
    const asset = await storeHanken(owner)
    const projectId = await newProject('borrower')
    await activateKit(projectId, kitWithFile(asset.id, 'OFL-1.1'))
    await expect(brandStyle(db, projectId)).rejects.toThrow(BrandFontError)
  })
})
