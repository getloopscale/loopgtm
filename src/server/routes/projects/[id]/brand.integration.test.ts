import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { brandKitSchema, type BrandUpload, type BrandView } from '../../../../shared/brand'
import loopscaleSymbols from '../../../brand/loopscale-symbols.json'
import { activate, createVersion, listVersions, readAsset, storeAsset } from '../../../brand/store'
import { SVG_CSP } from '../../../brand/svg'
import { testKit } from '../../../brand/test-kit'
import type { Database } from '../../../db'
import * as schema from '../../../db/schema'
import { brandAssetResponse } from '../../brand-assets/[id]'
import { projectBrand } from './brand'
import { startGeneration } from './brand/generate'
import { symbolResponse } from './brand/symbols/[name]'
import { uploadResponse } from './brand/uploads'
import { restoreVersion } from './brand/versions/[vid]/restore'

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

describe.skipIf(!url)('the brand routes', () => {
  let pool: pg.Pool
  let db: Database
  const projectIds: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({
        name,
        siteUrl: `https://brand-routes-${name}-${Date.now()}-${Math.random()}.test/`,
      })
      .returning()
    projectIds.push(project!.id)
    return project!.id
  }

  async function withKit(projectId: string, kit = testKit()) {
    const version = await createVersion(db, {
      projectId,
      kit,
      origin: 'import',
      author: 'import',
      summary: 'Imported',
    })
    return activate(db, version.id)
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

  describe('GET /api/brand-assets/:id', () => {
    it('serves a font with its type to someone who sees the project', async () => {
      const projectId = await newProject('font')
      const bytes = Buffer.from('wOF2-font-bytes')
      const asset = await storeAsset(db, {
        projectId,
        kind: 'font',
        mimeType: 'font/woff2',
        fileName: 'a.woff2',
        bytes,
      })
      const res = await brandAssetResponse(db, asset.id, null)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('font/woff2')
      expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true)
    })

    it('answers 404 to a member who was not invited to the project', async () => {
      const projectId = await newProject('hidden')
      const asset = await storeAsset(db, {
        projectId,
        kind: 'font',
        mimeType: 'font/woff2',
        fileName: 'a.woff2',
        bytes: Buffer.from('wOF2-hidden'),
      })
      expect((await brandAssetResponse(db, asset.id, [])).status).toBe(404)
      expect((await brandAssetResponse(db, asset.id, [projectId])).status).toBe(200)
    })

    it('serves a logo with the strict policy that keeps an SVG from running anything', async () => {
      const projectId = await newProject('logo')
      const asset = await storeAsset(db, {
        projectId,
        kind: 'logo',
        mimeType: 'image/svg+xml',
        fileName: 'logo.svg',
        bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      })
      const res = await brandAssetResponse(db, asset.id, null)
      expect(res.headers.get('content-security-policy')).toBe(SVG_CSP)
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    })

    it('answers 404 for an id that holds no asset', async () => {
      const res = await brandAssetResponse(db, '00000000-0000-4000-8000-000000000000', null)
      expect(res.status).toBe(404)
    })
  })

  describe('GET /api/projects/:id/brand/symbols/:name.svg', () => {
    const symbols = brandKitSchema.shape.symbols.parse(loopscaleSymbols)

    it('draws the symbol of the active kit with its light palette', async () => {
      const projectId = await newProject('symbol')
      await withKit(projectId, testKit({ symbols }))
      const res = await symbolResponse(db, projectId, 'deploy.svg')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/svg+xml')
      const svg = await res.text()
      expect(svg).toMatch(/^<svg /)
      expect(svg).toContain('stroke="#16191A"')
    })

    it('carries the strict policy and nosniff', async () => {
      const projectId = await newProject('headers')
      await withKit(projectId, testKit({ symbols }))
      const res = await symbolResponse(db, projectId, 'deploy.svg')
      expect(res.headers.get('content-security-policy')).toBe(
        "default-src 'none'; style-src 'unsafe-inline'",
      )
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    })

    it('answers 404 for a name the kit does not have, or a project with no kit', async () => {
      const projectId = await newProject('missing')
      expect((await symbolResponse(db, projectId, 'deploy.svg')).status).toBe(404)
      await withKit(projectId, testKit({ symbols }))
      expect((await symbolResponse(db, projectId, 'nothing.svg')).status).toBe(404)
      expect((await symbolResponse(db, projectId, 'deploy')).status).toBe(404)
    })
  })

  describe('POST /api/projects/:id/brand/versions/:vid/restore', () => {
    it('copies the old kit into version N+1 and makes it the active one', async () => {
      const projectId = await newProject('restore')
      const first = await withKit(projectId)
      const second = await createVersion(db, {
        projectId,
        kit: testKit({ imagery: { banned: ['robots', 'brains'], rules: [] } }),
        origin: 'proposal',
        author: 'bot:pixel',
        summary: 'Banned brains',
        baseVersionId: first.id,
      })
      await activate(db, second.id)

      const view = await restoreVersion(db, projectId, first.id, 'owner')
      expect(view.active?.number).toBe(3)
      expect(view.active?.origin).toBe('restore')
      expect(view.active?.restoredFromId).toBe(first.id)
      expect(view.active?.kit).toEqual(testKit())
      expect(view.versions.map((v) => [v.number, v.state])).toEqual([
        [3, 'active'],
        [2, 'superseded'],
        [1, 'superseded'],
      ])
      expect(await projectBrand(db, projectId)).toEqual(view)
    })

    it('refuses a version of another project', async () => {
      const projectId = await newProject('mine')
      const otherId = await newProject('theirs')
      const theirs = await withKit(otherId)
      await expect(restoreVersion(db, projectId, theirs.id, 'owner')).rejects.toThrow(
        /No brand version/,
      )
    })
  })

  describe('POST /api/projects/:id/brand/generate', () => {
    it('queues a generation for the project, with who asked, and answers 202', async () => {
      const projectId = await newProject('generate')
      const queued: unknown[] = []
      const res = await startGeneration(db, projectId, 'github:paulo', (input) =>
        queued.push(input),
      )
      expect(res.status).toBe(202)
      expect(queued).toEqual([{ projectId, author: 'github:paulo' }])
    })

    it('answers 404 and queues nothing for a project that does not exist', async () => {
      const queued: unknown[] = []
      const res = await startGeneration(
        db,
        '00000000-0000-4000-8000-000000000000',
        'owner',
        (input) => queued.push(input),
      )
      expect(res.status).toBe(404)
      expect(queued).toEqual([])
    })
  })

  describe('POST /api/projects/:id/brand/uploads', () => {
    const WOFF2 = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(64, 7)])
    const PNG = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 3),
    ])
    const SVG =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
    const LIGHT_LOGO = '55555555-5555-4555-8555-555555555555'
    const DARK_LOGO = '66666666-6666-4666-8666-666666666666'

    const font = (over: Partial<Extract<BrandUpload, { kind: 'font' }>> = {}): BrandUpload => ({
      kind: 'font',
      family: 'Hanken Grotesk',
      weight: '700',
      style: 'normal',
      licence: 'OFL-1.1',
      format: 'woff2',
      data: WOFF2.toString('base64'),
      ...over,
    })
    const logo = (mode: 'onLight' | 'onDark', bytes: Buffer | string): BrandUpload => ({
      kind: 'logo',
      mode,
      data: Buffer.from(bytes).toString('base64'),
    })
    const states = async (projectId: string) =>
      (await listVersions(db, projectId)).map((v) => [v.number, v.state])

    it('stores a font as version N+1, active at once, and supersedes the old version', async () => {
      const projectId = await newProject('upload-font')
      await withKit(projectId)
      const res = await uploadResponse(db, projectId, font(), 'github:paulo')
      expect(res.status).toBe(201)
      const view = (await res.json()) as BrandView
      expect(view.active?.number).toBe(2)
      expect(view.active?.origin).toBe('upload')
      expect(view.active?.author).toBe('github:paulo')
      const [file] = view.active!.kit.fonts.sans.files
      expect(file).toMatchObject({ format: 'woff2', weight: '700', style: 'normal' })
      const asset = await readAsset(db, file!.assetId)
      expect(asset?.bytes.equals(WOFF2)).toBe(true)
      expect(asset?.mimeType).toBe('font/woff2')
      expect(await states(projectId)).toEqual([
        [2, 'active'],
        [1, 'superseded'],
      ])
    })

    it('adds a weight to a family of the same name, and replaces a weight it already has', async () => {
      const projectId = await newProject('upload-weight')
      await withKit(projectId)
      await uploadResponse(db, projectId, font({ weight: '400' }), 'owner')
      await uploadResponse(db, projectId, font({ family: 'hanken grotesk' }), 'owner')
      const bolder = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(64, 9)])
      const res = await uploadResponse(
        db,
        projectId,
        font({ data: bolder.toString('base64') }),
        'owner',
      )
      const sans = ((await res.json()) as BrandView).active!.kit.fonts.sans
      expect(sans.family).toBe('Hanken Grotesk')
      expect(sans.files.map((f) => f.weight).sort()).toEqual(['400', '700'])
      const bold = sans.files.find((f) => f.weight === '700')!
      expect((await readAsset(db, bold.assetId))?.bytes.equals(bolder)).toBe(true)
    })

    it('replaces the sans family when the upload names another one', async () => {
      const projectId = await newProject('upload-family')
      await withKit(projectId)
      await uploadResponse(db, projectId, font({ weight: '400' }), 'owner')
      const res = await uploadResponse(
        db,
        projectId,
        font({ family: 'Inter', weight: '400', licence: 'unknown' }),
        'owner',
      )
      const sans = ((await res.json()) as BrandView).active!.kit.fonts.sans
      expect(sans.family).toBe('Inter')
      expect(sans.licence).toBe('unknown')
      expect(sans.files.map((f) => f.weight)).toEqual(['400'])
      expect(sans.fallback).toBe('ui-sans-serif, system-ui, sans-serif')
    })

    it('refuses a 3 MB font with its size, before storing anything', async () => {
      const projectId = await newProject('upload-large')
      await withKit(projectId)
      const large = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(3 * 1024 * 1024 - 4)])
      const res = await uploadResponse(
        db,
        projectId,
        font({ data: large.toString('base64') }),
        'owner',
      )
      expect(res.status).toBe(413)
      const { message } = (await res.json()) as { message: string }
      expect(message).toContain('3145728 bytes (3.0 MB)')
      expect(message).toContain('2 MB')
      expect(await states(projectId)).toEqual([[1, 'active']])
    })

    it('refuses a file whose bytes are not a font', async () => {
      const projectId = await newProject('upload-not-font')
      await withKit(projectId)
      const res = await uploadResponse(
        db,
        projectId,
        font({ data: PNG.toString('base64') }),
        'owner',
      )
      expect(res.status).toBe(400)
      expect(((await res.json()) as { message: string }).message).toMatch(/WOFF2 signature/)
      expect(await states(projectId)).toEqual([[1, 'active']])
    })

    it('refuses an SVG logo with a script, with the reason checkSvg gives', async () => {
      const projectId = await newProject('upload-script')
      await withKit(projectId)
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
      const res = await uploadResponse(db, projectId, logo('onLight', svg), 'owner')
      expect(res.status).toBe(400)
      expect(((await res.json()) as { message: string }).message).toContain(
        'element <script> is not allowed',
      )
      expect(await states(projectId)).toEqual([[1, 'active']])
    })

    it('replaces only the logo of the chosen mode', async () => {
      const projectId = await newProject('upload-logo')
      await withKit(projectId, testKit({ logos: { onLight: LIGHT_LOGO, onDark: DARK_LOGO } }))
      const res = await uploadResponse(db, projectId, logo('onDark', SVG), 'owner')
      expect(res.status).toBe(201)
      const { logos } = ((await res.json()) as BrandView).active!.kit
      expect(logos.onLight).toBe(LIGHT_LOGO)
      expect(logos.onDark).not.toBe(DARK_LOGO)
      const asset = await readAsset(db, logos.onDark!)
      expect(asset?.mimeType).toBe('image/svg+xml')
      expect(asset?.bytes.toString('utf8')).toBe(SVG)

      const png = await uploadResponse(db, projectId, logo('onLight', PNG), 'owner')
      const after = ((await png.json()) as BrandView).active!.kit.logos
      expect((await readAsset(db, after.onLight!))?.mimeType).toBe('image/png')
      expect(after.onDark).toBe(logos.onDark)
    })

    it('refuses the upload when the project has no kit, and says to generate one first', async () => {
      const projectId = await newProject('upload-no-kit')
      const res = await uploadResponse(db, projectId, font(), 'owner')
      expect(res.status).toBe(409)
      expect(((await res.json()) as { message: string }).message).toMatch(/Generate from site/)
      expect(await states(projectId)).toEqual([])
    })
  })
})
