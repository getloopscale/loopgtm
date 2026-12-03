import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { listImages, readImage, saveImage } from './library'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the image library', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let dir: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'images', siteUrl: `https://img-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    dir = mkdtempSync(join(tmpdir(), 'loopgtm-images-'))
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
    rmSync(dir, { recursive: true, force: true })
  })

  it('stores a generated image as WebP no wider than 1600px, and reads it back', async () => {
    const png = await sharp({
      create: { width: 2400, height: 1200, channels: 3, background: '#3a7' },
    })
      .png()
      .toBuffer()
    const saved = await saveImage(
      db,
      { projectId, origin: 'generated', prompt: 'a field', alt: 'A green field', bytes: png },
      dir,
    )
    expect(saved).toMatchObject({
      mimeType: 'image/webp',
      width: 1600,
      height: 800,
      alt: 'A green field',
    })
    expect(readdirSync(dir)).toEqual([`${saved.id}.webp`])
    const read = await readImage(db, saved.id, dir)
    expect((await sharp(read!.file).metadata()).format).toBe('webp')
    expect((await listImages(db, projectId)).map((i) => i.id)).toEqual([saved.id])
  })

  it('refuses bytes that are not an image', async () => {
    await expect(
      saveImage(db, { projectId, origin: 'upload', bytes: Buffer.from('not an image') }, dir),
    ).rejects.toThrow(/not an image/)
  })
})
