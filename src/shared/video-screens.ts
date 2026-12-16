import { z } from 'zod'

/** The largest screen a film takes: a full-page screenshot at 2x stays well under it. */
export const SCREEN_MAX_BYTES = 8 * 1024 * 1024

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
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
  size: number
}
