import { z } from 'zod'

/** A shared browser profile, named after the account it holds (`app-acme`), as ops/browser takes it. */
export const BROWSER_PROFILE = /^[a-z0-9][a-z0-9-]{0,39}$/

/**
 * The signed-in app the video agent films besides the site: its start page, and the shared browser
 * profile the owner signed in to it with. Null turns app filming off.
 */
export const videoAppSchema = z
  .object({
    appUrl: z
      .url()
      .refine((u) => new URL(u).protocol === 'https:', 'The app address must be https'),
    profile: z
      .string()
      .regex(BROWSER_PROFILE, 'Lowercase letters, digits and dashes, up to 40, such as app-acme'),
  })
  .nullable()

export type VideoApp = z.infer<typeof videoAppSchema>
