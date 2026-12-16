import { z } from 'zod'

/** The largest screen a film takes: a full-page screenshot at 2x stays well under it. */
export const SCREEN_MAX_BYTES = 8 * 1024 * 1024

/** The languages a film is made in, which a screen's words may be written in. */
export const SCREEN_LANGUAGES = ['en', 'pt-BR'] as const
export type ScreenLanguage = (typeof SCREEN_LANGUAGES)[number]

/**
 * `POST /api/projects/:id/video-screens`: a real screen of the product the studio must use in its
 * films. `caption` says what the screen shows, in plain words; the planner and the honesty
 * reviewer read it as a fact the film may show.
 */
export const videoScreenUploadSchema = z.object({
  name: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,47}$/,
      'Lowercase letters, digits and dashes, such as slack-approval-card',
    ),
  caption: z.string().trim().min(10).max(400),
  /** The language of the words on the screen, so a film only shows screens in its own language. */
  language: z.enum(SCREEN_LANGUAGES).nullable().default(null),
  /**
   * The text on the screen, as it reads. The studio accepts a number on screen when the repository
   * or one of these texts holds it, so a screen without it can only show the repository's numbers.
   */
  words: z.string().trim().max(8000).nullable().default(null),
  data: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Expected the file as base64, without a data: prefix'),
})

export type VideoScreenUpload = z.infer<typeof videoScreenUploadSchema>

/** A screen of the library as the panel lists it, without its bytes. */
export type VideoScreenView = {
  id: string
  name: string
  caption: string
  language: ScreenLanguage | null
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  size: number
}
