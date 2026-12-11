import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { count, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { BrandImportError, importBrand, localSource } from './import'
import { activeKit } from './store'
import { testKit } from './test-kit'
import { fakeWoff2, TOPICS, writeTestSite } from './test-site'

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

/** The website checkout beside this repository, when there is one. */
const WEBSITE = new URL('../../../../website/', import.meta.url).pathname

describe.skipIf(!url)('importing a brand kit from a site checkout', () => {
  let pool: pg.Pool
  let db: Database
  let site: string
  const projectIds: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://import-${name}-${Date.now()}-${Math.random()}.test/` })
      .returning()
    projectIds.push(project!.id)
    return project!.id
  }

  const rows = async (projectId: string) => ({
    versions: (
      await db
        .select({ n: count() })
        .from(schema.brandVersions)
        .where(eq(schema.brandVersions.projectId, projectId))
    )[0]!.n,
    assets: (
      await db
        .select({ n: count() })
        .from(schema.brandAssets)
        .where(eq(schema.brandAssets.projectId, projectId))
    )[0]!.n,
  })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  beforeEach(() => {
    site = mkdtempSync(join(tmpdir(), 'brand-site-'))
    writeTestSite(site)
  })

  afterEach(() => rmSync(site, { recursive: true, force: true }))

  afterAll(async () => {
    for (const id of projectIds) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('activates version 1 with the palettes of tokens.css', async () => {
    const projectId = await newProject('palette')
    const result = await importBrand(db, projectId, localSource(site))
    expect(result).toEqual({ status: 'created', version: 1 })
    const active = await activeKit(db, projectId)
    expect(active?.number).toBe(1)
    expect(active?.origin).toBe('import')
    expect(active?.kit.colors).toEqual(testKit().colors)
  })

  it('stores the fonts as OFL assets and points the kit at them', async () => {
    const projectId = await newProject('fonts')
    await importBrand(db, projectId, localSource(site))
    const kit = (await activeKit(db, projectId))!.kit
    expect(kit.fonts.sans.family).toBe('Hanken Grotesk')
    expect(kit.fonts.sans.licence).toBe('OFL-1.1')
    expect(kit.fonts.mono?.family).toBe('JetBrains Mono')
    const [file] = kit.fonts.sans.files
    expect(file).toMatchObject({ format: 'woff2', weight: '100 900', style: 'normal' })
    const [asset] = await db
      .select()
      .from(schema.brandAssets)
      .where(eq(schema.brandAssets.id, file!.assetId))
    expect(asset?.bytes.equals(fakeWoff2('hanken'))).toBe(true)
    expect(asset?.licence).toBe('OFL-1.1')
    const texts = await db
      .select({ kind: schema.brandAssets.kind })
      .from(schema.brandAssets)
      .where(eq(schema.brandAssets.projectId, projectId))
    expect(texts.filter((t) => t.kind === 'licence-text')).toHaveLength(2)
  })

  it('stores both LoopScale logos byte for byte', async () => {
    const projectId = await newProject('logos')
    await importBrand(db, projectId, localSource(site))
    const kit = (await activeKit(db, projectId))!.kit
    for (const [id, file] of [
      [kit.logos.onLight, 'loopscale-logo-on-light.svg'],
      [kit.logos.onDark, 'loopscale-logo-on-dark.svg'],
    ] as const) {
      const [asset] = await db
        .select()
        .from(schema.brandAssets)
        .where(eq(schema.brandAssets.id, id!))
      expect(asset?.mimeType).toBe('image/svg+xml')
      expect(asset?.bytes.equals(readFileSync(join(site, 'public/brand', file)))).toBe(true)
    }
  })

  it('carries the symbols, the cover colours and the imagery and motion rules', async () => {
    const projectId = await newProject('symbols')
    await importBrand(db, projectId, localSource(site))
    const kit = (await activeKit(db, projectId))!.kit
    expect(kit.symbols).toHaveLength(24)
    expect(kit.cover).toEqual({
      background: '#E4E1D8',
      topicColors: Object.fromEntries(TOPICS.map((t) => [t.slug, t.color])),
    })
    expect(kit.imagery.banned).toContain('padlocks on shields')
    expect(kit.motion.rules).toContain('Motion is CSS only and stays still under reduced motion.')
  })

  it('inserts nothing on a second run and reports the version it matches', async () => {
    const projectId = await newProject('again')
    await importBrand(db, projectId, localSource(site))
    const before = await rows(projectId)
    const result = await importBrand(db, projectId, localSource(site))
    expect(result).toEqual({ status: 'identical', version: 1 })
    expect(await rows(projectId)).toEqual(before)
  })

  it('refuses a site whose drawing of a symbol differs, and stores nothing', async () => {
    const projectId = await newProject('drift')
    const deploy = join(site, 'content/blog/covers/deploy.svg')
    writeFileSync(deploy, readFileSync(deploy, 'utf8').replace('#16191A', '#16191B'))
    const run = importBrand(db, projectId, localSource(site))
    await expect(run).rejects.toThrow(BrandImportError)
    await expect(importBrand(db, projectId, localSource(site))).rejects.toThrow(/deploy/)
    expect(await rows(projectId)).toEqual({ versions: 0, assets: 0 })
  })

  it('refuses an unsafe logo with the sanitiser reason, and stores nothing', async () => {
    const projectId = await newProject('unsafe')
    writeFileSync(
      join(site, 'public/brand/loopscale-logo-on-dark.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>',
    )
    await expect(importBrand(db, projectId, localSource(site))).rejects.toThrow(
      /loopscale-logo-on-dark\.svg.*<script>/,
    )
    expect(await rows(projectId)).toEqual({ versions: 0, assets: 0 })
  })

  it('refuses a font file that is not WOFF2, naming it', async () => {
    const projectId = await newProject('font')
    writeFileSync(join(site, 'public/fonts/HankenGrotesk-Variable.woff2'), 'not a font')
    await expect(importBrand(db, projectId, localSource(site))).rejects.toThrow(
      /HankenGrotesk-Variable\.woff2/,
    )
  })

  it.skipIf(!existsSync(join(WEBSITE, 'app/tokens.css')))(
    'reads the real website checkout into the palettes of its tokens.css',
    async () => {
      const projectId = await newProject('website')
      expect(await importBrand(db, projectId, localSource(WEBSITE))).toEqual({
        status: 'created',
        version: 1,
      })
      const kit = (await activeKit(db, projectId))!.kit
      expect(kit.colors).toEqual(testKit().colors)
      expect(kit.symbols).toHaveLength(24)
    },
  )
})
