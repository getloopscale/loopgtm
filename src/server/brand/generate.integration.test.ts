import { readFileSync } from 'node:fs'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { brandKitSchema } from '../../shared/brand'
import type { Database } from '../db'
import * as schema from '../db/schema'
import {
  BrandGenerationError,
  generateBrand,
  queueBrandAfterDocuments,
  type BrandDraft,
} from './generate'
import { activate, activeKit, createVersion, listVersions, readAsset } from './store'
import { testKit } from './test-kit'
import { fakeWoff2, TOKENS_CSS } from './test-site'

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

const LOGO = readFileSync(
  new URL('./fixtures/loopscale-logos/loopscale-logo-on-light.svg', import.meta.url),
)
const OFL =
  'Copyright 2021 The Hanken Grotesk Project Authors\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\n'

/** LoopScale's tokens with its own font, a font on a CDN and a logo in the header. */
function site(origin: string) {
  const files: Record<string, string | Buffer> = {
    [`${origin}/`]: `<html><head><link rel="stylesheet" href="/app.css"></head>
      <body><header><img class="site-logo" src="/brand/logo.svg" alt="LoopScale"></header></body></html>`,
    [`${origin}/app.css`]: `${TOKENS_CSS}
      @font-face { font-family: 'Hanken Grotesk'; src: url('/fonts/HankenGrotesk-Variable.woff2') format('woff2'); font-weight: 100 900; }
      @font-face { font-family: 'Hanken Grotesk'; src: url('https://fonts.cdn.test/hanken-italic.woff2') format('woff2'); font-style: italic; }`,
    [`${origin}/fonts/HankenGrotesk-Variable.woff2`]: fakeWoff2('hanken'),
    [`${origin}/fonts/HankenGrotesk-OFL.txt`]: OFL,
    [`${origin}/brand/logo.svg`]: LOGO,
  }
  const fetched: string[] = []
  const fetch = async (address: string) => {
    fetched.push(address)
    const body = files[address]
    if (body === undefined) return new Response('not found', { status: 404 })
    return new Response(typeof body === 'string' ? body : new Uint8Array(body))
  }
  return { fetch, fetched }
}

const KIT = testKit()
const DRAFT: BrandDraft = {
  summary: 'Lime on warm paper, from tokens.css',
  colors: KIT.colors,
  fonts: { sans: { family: 'Hanken Grotesk', fallback: 'ui-sans-serif, system-ui, sans-serif' } },
  logos: { onLight: 'logo-1' },
  coverBackground: '#FBFAF7',
  imagery: { banned: ['robots', 'stock photos'], rules: ['Screens are real product screens.'] },
  motion: { rules: [] },
}

describe.skipIf(!url)('generating a brand kit from the site', () => {
  let pool: pg.Pool
  let db: Database
  const projectIds: string[] = []
  const queuePreview = vi.fn(async (_versionId: string, _rationale: string | null) => undefined)

  async function newProject(name: string) {
    const origin = `https://${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.test`
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `${origin}/` })
      .returning()
    projectIds.push(project!.id)
    return { id: project!.id, origin }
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

  it('makes version 1 the active kit when the project has none', async () => {
    const project = await newProject('first')
    const { fetch } = site(project.origin)
    const result = await generateBrand(db, project.id, {
      fetch,
      generate: async () => DRAFT,
      queuePreview,
    })
    expect(result).toMatchObject({ version: 1, state: 'active' })
    expect(queuePreview).not.toHaveBeenCalledWith(result.versionId, expect.anything())
    const active = await activeKit(db, project.id)
    expect(active).toMatchObject({ number: 1, origin: 'site', baseVersionId: null })
    const kit = brandKitSchema.parse(active!.kit)
    expect(kit.colors).toEqual(KIT.colors)
    expect(kit.symbols).toEqual([])
    expect(kit.cover).toEqual({ background: '#FBFAF7', topicColors: {} })
  })

  it('stores the site font with the licence served next to it, and the logo', async () => {
    const project = await newProject('assets')
    const { fetch, fetched } = site(project.origin)
    await generateBrand(db, project.id, { fetch, generate: async () => DRAFT, queuePreview })
    const kit = brandKitSchema.parse((await activeKit(db, project.id))!.kit)
    expect(kit.fonts.sans).toMatchObject({ family: 'Hanken Grotesk', licence: 'OFL-1.1' })
    expect(kit.fonts.sans.files).toHaveLength(1)
    const font = await readAsset(db, kit.fonts.sans.files[0]!.assetId)
    expect(font?.bytes.equals(fakeWoff2('hanken'))).toBe(true)
    const logo = await readAsset(db, kit.logos.onLight!)
    expect(logo?.mimeType).toBe('image/svg+xml')
    expect(fetched.some((u) => u.includes('fonts.cdn.test'))).toBe(false)
  })

  it('proposes the generated kit when one is active, and keeps the active one', async () => {
    const project = await newProject('second')
    const existing = await createVersion(db, {
      projectId: project.id,
      kit: testKit(),
      origin: 'import',
      author: 'import',
      summary: 'Imported',
    })
    await activate(db, existing.id)
    const { fetch } = site(project.origin)
    const result = await generateBrand(db, project.id, {
      fetch,
      generate: async () => DRAFT,
      queuePreview,
    })
    expect(result).toMatchObject({ version: 2, state: 'proposed' })
    expect((await activeKit(db, project.id))!.id).toBe(existing.id)
    expect(queuePreview).toHaveBeenCalledWith(
      result.versionId,
      expect.stringContaining('Generated from'),
    )
    const [proposed] = await listVersions(db, project.id)
    expect(proposed).toMatchObject({ number: 2, state: 'proposed', baseVersionId: existing.id })
  })

  it('retries an invalid draft once with the error, then fails with it', async () => {
    const project = await newProject('invalid')
    const { fetch } = site(project.origin)
    const invented = {
      ...DRAFT,
      colors: { ...KIT.colors, light: { ...KIT.colors.light, accent: '#123456' } },
    }
    const generate = vi.fn(async () => invented)
    const run = generateBrand(db, project.id, { fetch, generate, queuePreview })
    await expect(run).rejects.toBeInstanceOf(BrandGenerationError)
    await expect(run).rejects.toThrow(/colors\.light\.accent #123456 is not a colour of the site/)
    expect(generate).toHaveBeenCalledTimes(2)
    const retry = generate.mock.calls[1] as unknown as [{ message: string }]
    expect(retry[0].message).toContain('colors.light.accent #123456 is not a colour of the site')
    expect(await listVersions(db, project.id)).toEqual([])
  })

  it('uses a corrected draft on the retry', async () => {
    const project = await newProject('corrected')
    const { fetch } = site(project.origin)
    const generate = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({ ...DRAFT, coverBackground: 'lime' })
      .mockResolvedValueOnce(DRAFT)
    const result = await generateBrand(db, project.id, { fetch, generate, queuePreview })
    expect(result).toMatchObject({ version: 1, state: 'active' })
  })

  describe('the automatic trigger after the strategy documents', () => {
    const ready = [{ state: 'ready' }, { state: 'failed' }]

    it('queues a generation after documents are written for a project with no kit', async () => {
      const project = await newProject('trigger')
      const enqueue = vi.fn(async () => ({ jobId: 'job-1' }))
      expect(await queueBrandAfterDocuments(db, project.id, ready, enqueue)).toBe(true)
      expect(enqueue).toHaveBeenCalledWith({
        name: 'generate-brand',
        input: { projectId: project.id },
        idempotencyKey: `first-kit:${project.id}`,
      })
    })

    it('queues nothing when the project already has a kit', async () => {
      const project = await newProject('has-kit')
      const version = await createVersion(db, {
        projectId: project.id,
        kit: testKit(),
        origin: 'import',
        author: 'import',
        summary: 'Imported',
      })
      await activate(db, version.id)
      const enqueue = vi.fn(async () => ({ jobId: 'job-1' }))
      expect(await queueBrandAfterDocuments(db, project.id, ready, enqueue)).toBe(false)
      expect(enqueue).not.toHaveBeenCalled()
    })

    it('queues nothing when no document was written', async () => {
      const project = await newProject('no-docs')
      const enqueue = vi.fn(async () => ({ jobId: 'job-1' }))
      await queueBrandAfterDocuments(db, project.id, [{ state: 'failed' }], enqueue)
      expect(enqueue).not.toHaveBeenCalled()
    })
  })
})
