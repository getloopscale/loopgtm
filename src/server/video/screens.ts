import { and, asc, eq, isNull, or } from 'drizzle-orm'
import sharp from 'sharp'

import {
  SCREEN_LANGUAGES,
  SCREEN_MAX_BYTES,
  type ScreenLanguage,
  type VideoScreenUpload,
  type VideoScreenView,
} from '../../shared/video-screens'
import type { Database } from '../db'
import { videoScreens } from '../db/schema'

/** The file is not a screen a film can use: not a PNG or JPEG, or too large. */
export class ScreenRefusedError extends Error {
  override name = 'ScreenRefusedError'
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff]
const startsWith = (bytes: Buffer, magic: number[]) => magic.every((b, i) => bytes[i] === b)

/** The type of a screen, read from its bytes; null for anything else. */
export function screenType(bytes: Buffer): VideoScreenView['mimeType'] | null {
  if (startsWith(bytes, PNG)) return 'image/png'
  if (startsWith(bytes, JPEG)) return 'image/jpeg'
  return null
}

const VIEW = {
  id: videoScreens.id,
  name: videoScreens.name,
  caption: videoScreens.caption,
  language: videoScreens.language,
  mimeType: videoScreens.mimeType,
  width: videoScreens.width,
  height: videoScreens.height,
  size: videoScreens.size,
}

/** The project's film screens, by name, without their bytes. */
export async function listScreens(db: Database, projectId: string): Promise<VideoScreenView[]> {
  return db
    .select(VIEW)
    .from(videoScreens)
    .where(eq(videoScreens.projectId, projectId))
    .orderBy(asc(videoScreens.name))
}

/** Stores a screen, replacing the one of the same name. Throws ScreenRefusedError for a bad file. */
export async function saveScreen(
  db: Database,
  projectId: string,
  upload: Omit<VideoScreenUpload, 'language' | 'words'> & {
    language?: ScreenLanguage | null
    words?: string | null
  },
): Promise<VideoScreenView> {
  const bytes = Buffer.from(upload.data, 'base64')
  if (bytes.length > SCREEN_MAX_BYTES) {
    throw new ScreenRefusedError(
      `The screen is ${(bytes.length / 1048576).toFixed(1)} MB; the most a film screen takes is ${SCREEN_MAX_BYTES / 1048576} MB`,
    )
  }
  const mimeType = screenType(bytes)
  if (!mimeType) throw new ScreenRefusedError('A film screen must be a PNG or JPEG image')
  const { width, height } = await sharp(bytes).metadata()
  if (!width || !height) throw new ScreenRefusedError('The image has no size; it may be damaged')
  const values = {
    name: upload.name,
    caption: upload.caption,
    language: upload.language ?? null,
    words: upload.words || null,
    mimeType,
    width,
    height,
    size: bytes.length,
    bytes,
  }
  const [row] = await db
    .insert(videoScreens)
    .values({ projectId, ...values })
    .onConflictDoUpdate({
      target: [videoScreens.projectId, videoScreens.name],
      set: { ...values, createdAt: new Date() },
    })
    .returning(VIEW)
  return row!
}

/** Deletes a screen; false when the project has no screen with this id. */
export async function deleteScreen(
  db: Database,
  projectId: string,
  screenId: string,
): Promise<boolean> {
  const rows = await db
    .delete(videoScreens)
    .where(and(eq(videoScreens.projectId, projectId), eq(videoScreens.id, screenId)))
    .returning({ id: videoScreens.id })
  return rows.length > 0
}

/** One screen with its bytes, for the panel's preview; undefined when there is none. */
export async function readScreen(db: Database, projectId: string, screenId: string) {
  const [row] = await db
    .select({ mimeType: videoScreens.mimeType, bytes: videoScreens.bytes })
    .from(videoScreens)
    .where(and(eq(videoScreens.projectId, projectId), eq(videoScreens.id, screenId)))
  return row
}

export type FilmScreen = VideoScreenView & { bytes: Buffer; words: string | null }

/**
 * The screens a film in `language` may show, with their bytes, for the studio: those written in
 * that language and those with no words of a language.
 */
export async function filmScreens(
  db: Database,
  projectId: string,
  language: string,
): Promise<FilmScreen[]> {
  const written = SCREEN_LANGUAGES.find((l) => l === language)
  return db
    .select({ ...VIEW, bytes: videoScreens.bytes, words: videoScreens.words })
    .from(videoScreens)
    .where(
      and(
        eq(videoScreens.projectId, projectId),
        written
          ? or(isNull(videoScreens.language), eq(videoScreens.language, written))
          : isNull(videoScreens.language),
      ),
    )
    .orderBy(asc(videoScreens.name))
}

/** The screens as facts for the planner and the honesty reviewer. */
export function screensText(screens: readonly Pick<VideoScreenView, 'name' | 'caption'>[]): string {
  if (screens.length === 0) return ''
  return [
    '### Real screens the film can show',
    'Each is a screen of the product, approved by the owner. A scene may show what a caption says, and nothing a caption does not. A screen whose caption says it shows demo data shows a made-up company: its names and numbers are never a result of this company or of a customer.',
    ...screens.map((s) => `- ${s.name}: ${s.caption}`),
  ].join('\n')
}
