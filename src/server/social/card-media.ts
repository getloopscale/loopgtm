/**
 * The files of a card, read from where LoopGTM keeps them, for a publisher that hands them to a
 * browser: images from the library, videos from the video studio's folder.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { and, eq } from 'drizzle-orm'

import { cardVideo } from '../../shared/card-media'
import type { Database } from '../db'
import { videos } from '../db/schema'
import { readImage } from '../images/library'
import { videosDir } from '../video/make'

export type MediaFile = { name: string; mimeType: string; buffer: Buffer }

export class CardMediaError extends Error {
  override name = 'CardMediaError'
}

const IMAGE_URL = /^\/api\/images\/([0-9a-f-]{36})$/

export async function loadCardMedia(db: Database, url: string): Promise<MediaFile> {
  const video = cardVideo(url)
  if (video) {
    const [row] = await db
      .select()
      .from(videos)
      .where(and(eq(videos.id, video.videoId), eq(videos.projectId, video.projectId)))
    const variant = row?.variants.find((v) => v.ratio === video.ratio)
    if (!row || row.state !== 'ready' || !variant) {
      throw new CardMediaError(`The video ${video.videoId} has no ready ${video.ratio} file`)
    }
    return {
      name: variant.file,
      mimeType: 'video/mp4',
      buffer: await readFile(join(videosDir(), row.id, variant.file)),
    }
  }
  const id = IMAGE_URL.exec(url)?.[1]
  if (!id) throw new CardMediaError(`Not an image of the library nor a video: ${url}`)
  const found = await readImage(db, id)
  if (!found) throw new CardMediaError(`The image ${id} is not in the library`)
  return { name: found.row.fileName, mimeType: found.row.mimeType, buffer: found.file }
}
