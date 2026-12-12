import type { BrandKit, BrandUpload } from '../../shared/brand'
import type { Database } from '../db'
import {
  checkFontSignature,
  FONT_MAX_BYTES,
  LOGO_MAX_BYTES,
  logoFromBytes,
  tooLargeReason,
} from './generate'
import { activeKit, reviseActive, storeAsset, NoActiveKitError, type BrandVersion } from './store'

type FontUpload = Extract<BrandUpload, { kind: 'font' }>
type FontFile = BrandKit['fonts']['sans']['files'][number]

/** A kit font holds at most this many files, as the kit schema allows. */
const MAX_FONT_FILES = 8

/** Raised when an uploaded file is over its size cap; the message names its size and the cap. */
export class UploadTooLargeError extends Error {
  constructor(what: string, reason: string) {
    super(`The ${what} was refused: ${reason}`)
    this.name = 'UploadTooLargeError'
  }
}

/** Raised when an uploaded file is not what it claims to be, or does not fit the kit. */
export class UploadRefusedError extends Error {
  constructor(what: string, reason: string) {
    super(`The ${what} was refused: ${reason}`)
    this.name = 'UploadRefusedError'
  }
}

/** The decoded size of a base64 string, read from its length so nothing is decoded first. */
function decodedSize(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return Math.floor((data.length * 3) / 4) - padding
}

/**
 * The kit with an uploaded font file in its sans family. A family of the same name (letter case
 * aside) gains the file, which replaces a file of the same weight and style; another name replaces
 * the family and its files and keeps the fallback. The licence given applies to the whole family.
 */
export function withFont(kit: BrandKit, upload: FontUpload, file: FontFile): BrandKit {
  const sans = kit.fonts.sans
  if (sans.family.toLowerCase() !== upload.family.toLowerCase()) {
    return {
      ...kit,
      fonts: {
        ...kit.fonts,
        sans: {
          family: upload.family,
          files: [file],
          licence: upload.licence,
          fallback: sans.fallback,
        },
      },
    }
  }
  const files = [
    ...sans.files.filter((f) => f.weight !== file.weight || f.style !== file.style),
    file,
  ]
  if (files.length > MAX_FONT_FILES) {
    throw new UploadRefusedError(
      'font',
      `${sans.family} already has ${MAX_FONT_FILES} files, the most a kit font holds; upload a weight it has to replace it`,
    )
  }
  return { ...kit, fonts: { ...kit.fonts, sans: { ...sans, files, licence: upload.licence } } }
}

const MODE_TEXT = { onLight: 'on light', onDark: 'on dark' } as const

/**
 * Stores an owner's font or logo and makes it part of the active kit at once, as the project's
 * next version with origin `upload`. The size is checked from the base64 length before decoding,
 * then the bytes: a font's signature must match its declared format, and a logo must be a PNG,
 * a WebP or an SVG that passes `checkSvg`. Throws `NoActiveKitError` when the project has no kit,
 * before anything is stored.
 */
export async function uploadBrandFile(
  db: Database,
  projectId: string,
  upload: BrandUpload,
  author: string,
): Promise<BrandVersion> {
  const what = upload.kind
  const limit = upload.kind === 'font' ? FONT_MAX_BYTES : LOGO_MAX_BYTES
  const size = decodedSize(upload.data)
  if (size > limit) throw new UploadTooLargeError(what, tooLargeReason(size, limit))
  if (!(await activeKit(db, projectId))) throw new NoActiveKitError(projectId)
  const bytes = Buffer.from(upload.data, 'base64')
  const refuse = (reason: string) => new UploadRefusedError(what, reason)

  if (upload.kind === 'font') {
    checkFontSignature(bytes, upload.format, refuse)
    const asset = await storeAsset(db, {
      projectId,
      kind: 'font',
      mimeType: `font/${upload.format}`,
      fileName: `${upload.family.replace(/ /g, '-')}-${upload.weight.replace(/ /g, '-')}-${upload.style}.${upload.format}`,
      bytes,
      licence: upload.licence,
    })
    const file: FontFile = {
      assetId: asset.id,
      format: upload.format,
      weight: upload.weight,
      style: upload.style,
    }
    return reviseActive(db, {
      projectId,
      origin: 'upload',
      author,
      summary: `Uploaded the font ${upload.family} ${upload.weight} ${upload.style} (${upload.format})`,
      change: (kit) => withFont(kit, upload, file),
    })
  }

  const logo = logoFromBytes(bytes, refuse)
  const asset = await storeAsset(db, { projectId, kind: 'logo', ...logo })
  return reviseActive(db, {
    projectId,
    origin: 'upload',
    author,
    summary: `Uploaded the logo ${MODE_TEXT[upload.mode]}`,
    change: (kit) => ({ ...kit, logos: { ...kit.logos, [upload.mode]: asset.id } }),
  })
}
