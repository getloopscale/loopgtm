import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { brandKitSchema } from '../../../../shared/brand'
import loopscaleSymbols from '../../../brand/loopscale-symbols.json'
import { activate, createVersion, storeAsset } from '../../../brand/store'
import { SVG_CSP } from '../../../brand/svg'
import { testKit } from '../../../brand/test-kit'
import type { Database } from '../../../db'
import * as schema from '../../../db/schema'
import { brandAssetResponse } from '../../brand-assets/[id]'
import { projectBrand } from './brand'
import { startGeneration } from './brand/generate'
import { symbolResponse } from './brand/symbols/[name]'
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
})
