import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { desc, eq } from 'drizzle-orm'
import sharp, { type OutputInfo } from 'sharp'

import type { Database } from '../db'
import { images } from '../db/schema'

/** Wider than any place the site or a post shows an image. */
const MAX_WIDTH = 1600
const WEBP_QUALITY = 80

/** Where image files live: `LOOPGTM_STORAGE_DIR`, or `storage/images` in the working directory. */
export function storageDir(env: NodeJS.ProcessEnv = process.env) {
  return env.LOOPGTM_STORAGE_DIR ?? join(process.cwd(), 'storage', 'images')
}

/** Converts an image to WebP at a width the pages use, stores the file and records it. */
export async function saveImage(
  db: Database,
  input: {
    projectId: string
    origin: 'generated' | 'upload'
    bytes: Uint8Array
    prompt?: string | null
    alt?: string | null
  },
  dir = storageDir(),
) {
  let webp: { data: Buffer; info: OutputInfo }
  try {
    webp = await sharp(input.bytes)
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true })
  } catch (error) {
    throw new Error(
      `The file is not an image sharp can read: ${error instanceof Error ? error.message : error}`,
    )
  }
  const id = crypto.randomUUID()
  const fileName = `${id}.webp`
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, fileName), webp.data)
  const [row] = await db
    .insert(images)
    .values({
      id,
      projectId: input.projectId,
      origin: input.origin,
      prompt: input.prompt ?? null,
      alt: input.alt ?? null,
      mimeType: 'image/webp',
      fileName,
      width: webp.info.width,
      height: webp.info.height,
      bytes: webp.data.length,
    })
    .returning()
  return row!
}

export async function readImage(db: Database, id: string, dir = storageDir()) {
  const [row] = await db.select().from(images).where(eq(images.id, id))
  if (!row) return undefined
  return { row, file: await readFile(join(dir, row.fileName)) }
}

export async function listImages(db: Database, projectId: string) {
  return db
    .select()
    .from(images)
    .where(eq(images.projectId, projectId))
    .orderBy(desc(images.createdAt))
}
