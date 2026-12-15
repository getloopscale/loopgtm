/**
 * Uploads the files of a card to X before its post is created (API v2, chunked upload). An upload
 * shows nothing on the account, so any failure here means the platform created no post.
 */
import { setTimeout as wait } from 'node:timers/promises'

import { z } from 'zod'

import { cardVideo } from '../../shared/card-media'
import { PublishError } from '../queue/publish'

import type { MediaFile } from './card-media'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export type XMediaDeps = {
  token: string
  fetch: Fetch
  /** Reads a card's file by its address in the panel. */
  load?: (url: string) => Promise<MediaFile>
  sleep?: (ms: number) => Promise<unknown>
}

const UPLOAD = 'https://api.x.com/2/media/upload'
/** X takes segments of up to 8 MB. */
const CHUNK_BYTES = 4 * 1024 * 1024
const MAX_IMAGES = 4
/** X says how long to wait between checks; a video still processing after this many is given up. */
const MAX_STATUS_CHECKS = 120
const DEFAULT_CHECK_SECONDS = 5

const uploadAnswer = z.object({
  data: z.object({
    id: z.string(),
    processing_info: z
      .object({ state: z.string(), check_after_secs: z.number().optional() })
      .optional(),
  }),
})

const nothingSent = (message: string, retryable: boolean) =>
  new PublishError(message, { created: false, retryable })

/** The ids X gives the card's files, in order, ready to attach to a post. */
export async function uploadCardMedia(
  media: readonly { url: string }[],
  deps: XMediaDeps,
): Promise<string[]> {
  if (!media.length) return []
  const videos = media.filter((m) => cardVideo(m.url)).length
  if (videos ? media.length > 1 : media.length > MAX_IMAGES) {
    throw nothingSent(
      `An X post takes one video alone or up to ${MAX_IMAGES} images; this card has ${videos} video(s) among ${media.length} files`,
      false,
    )
  }
  // Every file is read before the first upload, so a missing one costs nothing.
  const files: MediaFile[] = []
  for (const { url } of media) {
    try {
      if (!deps.load) throw new Error('this publisher has no reader for card files')
      files.push(await deps.load(url))
    } catch (error) {
      throw nothingSent(
        `Could not read ${url}: ${error instanceof Error ? error.message : String(error)}`,
        false,
      )
    }
  }
  const ids: string[] = []
  for (const file of files) ids.push(await uploadFile(file, deps))
  return ids
}

async function uploadFile(file: MediaFile, deps: XMediaDeps): Promise<string> {
  const call = async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${deps.token}`)
    let res: Response
    try {
      res = await deps.fetch(url, { ...init, headers })
    } catch (error) {
      throw nothingSent(
        `X did not answer the upload of ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
        true,
      )
    }
    if (res.ok) return res
    if (res.status === 401 || res.status === 403) {
      throw nothingSent(
        `X refused the upload of ${file.name} (HTTP ${res.status}): the connection may not upload files, so connect X again on the Setup page`,
        false,
      )
    }
    const detail = (await res.text().catch(() => '')).slice(0, 300)
    throw nothingSent(
      `X refused the upload of ${file.name}: HTTP ${res.status} ${detail}`.trim(),
      res.status === 429 || res.status >= 500,
    )
  }
  const read = async (res: Response) => {
    const answer = uploadAnswer.safeParse(await res.json().catch(() => undefined))
    if (!answer.success) {
      throw nothingSent(`X answered the upload of ${file.name} without a media id`, true)
    }
    return answer.data.data
  }

  const { id } = await read(
    await call(`${UPLOAD}/initialize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        media_type: file.mimeType,
        total_bytes: file.buffer.byteLength,
        media_category: file.mimeType.startsWith('video/') ? 'tweet_video' : 'tweet_image',
      }),
    }),
  )
  for (let i = 0; i * CHUNK_BYTES < file.buffer.byteLength; i++) {
    const part = new FormData()
    part.set('segment_index', String(i))
    const bytes = new Uint8Array(file.buffer.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES))
    part.set('media', new Blob([bytes], { type: file.mimeType }), file.name)
    await call(`${UPLOAD}/${id}/append`, { method: 'POST', body: part })
  }

  let status = await read(await call(`${UPLOAD}/${id}/finalize`, { method: 'POST' }))
  for (let checks = 0; ; checks++) {
    const processing = status.processing_info
    if (!processing || processing.state === 'succeeded') return id
    if (processing.state === 'failed') {
      throw nothingSent(`X could not process ${file.name}`, false)
    }
    if (checks === MAX_STATUS_CHECKS) {
      throw nothingSent(`X was still processing ${file.name} after ${checks} checks`, true)
    }
    await (deps.sleep ?? wait)((processing.check_after_secs ?? DEFAULT_CHECK_SECONDS) * 1000)
    status = await read(await call(`${UPLOAD}?command=STATUS&media_id=${id}`))
  }
}
