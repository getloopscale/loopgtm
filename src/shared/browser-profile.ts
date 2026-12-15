import { z } from 'zod'

/**
 * A browser profile several bots share, named after the account it is signed in to, such as
 * `x-luisgutenberg`: the site, a dash, then the account. The owner signs in once and every bot
 * that names the profile uses that session.
 */
export const browserProfileSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{0,39}$/,
    'A browser profile is up to 40 lowercase letters, digits and dashes, such as x-yourbrand',
  )

/** The sites whose sign-in LoopGTM checks, by the first word of a profile's name. */
export const CHECKED_SITES = ['x', 'linkedin', 'google'] as const
export type CheckedSite = (typeof CHECKED_SITES)[number]

/** The account a profile is signed in to, read from its name (`x-acme` is the account acme). */
export function profileAccount(profile: string): string {
  return profile.slice(profile.indexOf('-') + 1)
}

/** The site a profile is for, read from its name (`x-acme` is for X), or null for any other. */
export function profileSite(profile: string): CheckedSite | null {
  const site = profile.split('-')[0]
  return CHECKED_SITES.find((s) => s === site) ?? null
}
