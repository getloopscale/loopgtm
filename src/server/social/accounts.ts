/**
 * Which account a card goes out from. The publishers, the cards in Slack and the accounts table of
 * Setup all ask here, so what the owner reads is what happens.
 */
import { and, eq } from 'drizzle-orm'

import { profileAccount, profileSite } from '../../shared/browser-profile'
import type { Database } from '../db'
import { bots, projects } from '../db/schema'

/** The part of a bot that decides where its X posts go. */
export type XPoster = { browserProfile: string | null; postsWithXConnection: boolean }

/** The user name the X connection posts as, or null when X is not connected. */
export type ApiAccount = () => Promise<string | null>

/**
 * The X account connected beside the first one that a bot's posts go out as: the account of its
 * browser profile, when that account has its own connection. Undefined means the first connection
 * or the browser. A bot set to post with the connection keeps the first one.
 */
export function xOwnConnection(bot: XPoster, otherAccounts: readonly string[]): string | undefined {
  const profile = bot.browserProfile
  if (!profile || profileSite(profile) !== 'x' || bot.postsWithXConnection) return undefined
  const account = profileAccount(profile)
  return otherAccounts.includes(account) ? account : undefined
}

/** The browser profile a bot's X posts go out from, or null when they go out with a connection. */
export async function xPostingProfile(
  bot: XPoster,
  apiAccount: ApiAccount,
  otherAccounts: readonly string[],
): Promise<string | null> {
  const profile = bot.browserProfile
  if (!profile || profileSite(profile) !== 'x' || bot.postsWithXConnection) return null
  if (xOwnConnection(bot, otherAccounts)) return null
  return (await apiAccount()) === profileAccount(profile) ? null : profile
}

/** The browser profile a bot's LinkedIn posts go out from, or null when it has none. */
export function linkedinPostingProfile(profile: string | null | undefined): string | null {
  return profile && profileSite(profile) === 'linkedin' ? profile : null
}

/** The account a card goes out from, as the owner reads it before deciding; null off X and LinkedIn. */
export async function cardAccount(
  db: Database,
  card: { projectId: string; agent: string; channel: string },
  apiAccount: ApiAccount,
  otherAccounts: readonly string[],
): Promise<string | null> {
  const browserOnX = card.channel === 'x-reply' || card.channel === 'x-repost'
  if (card.channel !== 'x' && !browserOnX && card.channel !== 'linkedin') return null
  const [bot] = await db
    .select({
      browserProfile: bots.browserProfile,
      postsWithXConnection: bots.postsWithXConnection,
    })
    .from(bots)
    .where(and(eq(bots.projectId, card.projectId), eq(bots.handle, card.agent)))

  if (card.channel === 'linkedin') {
    const [project] = await db
      .select({ name: projects.name, page: projects.linkedinPage })
      .from(projects)
      .where(eq(projects.id, card.projectId))
    const profile = linkedinPostingProfile(bot?.browserProfile)
    if (project?.page) {
      return profile
        ? `the ${project.name} company page on LinkedIn`
        : `no account: @${card.agent} cannot post on the ${project.name} company page`
    }
    return profile
      ? `${profileAccount(profile)} on LinkedIn`
      : 'the personal LinkedIn profile connected in Setup'
  }

  if (browserOnX) {
    const profile = bot?.browserProfile
    return profile && profileSite(profile) === 'x'
      ? `@${profileAccount(profile)} on X`
      : `no account: @${card.agent} has no X browser profile`
  }

  try {
    const own = bot ? xOwnConnection(bot, otherAccounts) : undefined
    if (own) return `@${own} on X`
    const profile = bot ? await xPostingProfile(bot, apiAccount, otherAccounts) : null
    if (profile) return `@${profileAccount(profile)} on X`
    const connected = await apiAccount()
    return connected ? `@${connected} on X` : 'no account: X is not connected in Setup'
  } catch (error) {
    // The card still reaches the owner, and says what it could not tell.
    console.error(
      JSON.stringify({
        event: 'card_account_unreadable',
        projectId: card.projectId,
        agent: card.agent,
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    return 'could not be read from X now; see the accounts in Setup before you publish'
  }
}
