import { and, asc, eq, isNotNull } from 'drizzle-orm'

import { profileSite, type CheckedSite } from '../../shared/browser-profile'
import type { Database } from '../db'
import { bots } from '../db/schema'

/** A shared profile whose account is no longer signed in, with the bots that use it. */
export type SignedOutProfile = {
  projectId: string
  profile: string
  site: CheckedSite
  bots: string[]
}

/**
 * The shared profiles of enabled bots, for the sites LoopGTM knows how to check, that no longer
 * hold a sign-in. Each profile of a project is checked once, however many bots name it.
 */
export async function signedOutProfiles(
  db: Database,
  signedIn: (profile: string, site: CheckedSite) => Promise<boolean>,
): Promise<SignedOutProfile[]> {
  const rows = await db
    .select({ projectId: bots.projectId, profile: bots.browserProfile, handle: bots.handle })
    .from(bots)
    .where(and(eq(bots.enabled, true), isNotNull(bots.browserProfile)))
    .orderBy(asc(bots.handle))
  const byProfile = new Map<string, SignedOutProfile>()
  for (const row of rows) {
    const site = row.profile ? profileSite(row.profile) : null
    if (!row.profile || !site) continue
    const key = `${row.projectId}:${row.profile}`
    const entry = byProfile.get(key) ?? {
      projectId: row.projectId,
      profile: row.profile,
      site,
      bots: [],
    }
    entry.bots.push(row.handle)
    byProfile.set(key, entry)
  }
  const out: SignedOutProfile[] = []
  for (const entry of byProfile.values()) {
    if (!(await signedIn(entry.profile, entry.site))) out.push(entry)
  }
  return out
}

const SITE_NAMES: Record<CheckedSite, string> = { x: 'X', linkedin: 'LinkedIn', google: 'Google' }

/** What the lead bot tells the owner about a profile signed out. */
export function signedOutMessage(sender: string, profile: SignedOutProfile, computerLink: string) {
  const who = profile.bots.map((b) => `@${b}`).join(', ')
  return `*${sender}*: the ${SITE_NAMES[profile.site]} account in the browser profile \`${profile.profile}\` is signed out, so ${who} cannot use it. Sign in again here: ${computerLink}`
}
