import { and, asc, desc, eq, isNotNull } from 'drizzle-orm'

import { blogArticleUrls } from '../../shared/brave'
import { profileAccount, profileSite, type CheckedSite } from '../../shared/browser-profile'
import { linkedinPageUrl } from '../../shared/linkedin-page'
import type { PublishingAccount, PublishingAccountsView } from '../../shared/panel'
import type { Database } from '../db'
import { articles, bots, drafts, projects } from '../db/schema'
import {
  linkedinPostingProfile,
  xOwnConnection,
  xPostingProfile,
  type ApiAccount,
} from './accounts'
import { XTokenError } from './x'
import { siteLabel } from '../../shared/site'

export type PublishingAccountsDeps = {
  apiAccount: ApiAccount
  /** The X accounts connected beside the first one; none when left out. */
  otherAccounts?: string[]
  xConnected: boolean
  linkedinConnected: boolean
  /** Whether a browser profile still holds its sign-in; null when this instance has no browser. */
  signedIn: ((profile: string, site: CheckedSite) => Promise<boolean>) | null
  /** Where the owner signs a bot's browser in again. */
  computerLink: (projectId: string, handle: string) => string
}

type Bot = typeof bots.$inferSelect
type Use = PublishingAccount['bots'][number]

const postsOnX = (bot: Bot) =>
  bot.tools.includes('queue_x_post') ||
  bot.tasks.some((t) => t === 'x-posts' || t === 'release-posts')
const postsOnLinkedin = (bot: Bot) =>
  bot.tools.includes('queue_linkedin_post') || bot.tasks.includes('linkedin-posts')

/**
 * Every account a project's cards go out from, with who uses it, whether its sign-in still holds
 * and the last post that went out there. It follows the rules of `accounts.ts`, as the publishers do.
 */
export async function publishingAccounts(
  db: Database,
  projectId: string,
  deps: PublishingAccountsDeps,
): Promise<PublishingAccountsView | null> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  if (!project) return null
  const all = await db
    .select()
    .from(bots)
    .where(eq(bots.projectId, projectId))
    .orderBy(asc(bots.createdAt), asc(bots.handle))
  const team = all.filter((b) => b.enabled)

  let xConnection: string | null = null
  let xStatus: PublishingAccount['status'] = deps.xConnected ? 'ready' : 'not_connected'
  if (deps.xConnected) {
    try {
      xConnection = await deps.apiAccount()
    } catch (error) {
      // Setup still lists every other account; only this one shows what is wrong.
      console.error(
        JSON.stringify({
          event: 'x_account_unreadable',
          projectId,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      xStatus =
        error instanceof XTokenError && (error.status === 400 || error.status === 401)
          ? 'signed_out'
          : 'unknown'
    }
  }
  const apiAccount = async () => xConnection

  // The agents of automations are no bots; their cards go out as a card with no bot does.
  const published = await db
    .selectDistinctOn([drafts.channel, drafts.agent], {
      channel: drafts.channel,
      agent: drafts.agent,
      url: drafts.externalUrl,
      at: drafts.publishedAt,
    })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.status, 'published'),
        isNotNull(drafts.publishedAt),
      ),
    )
    .orderBy(drafts.channel, drafts.agent, desc(drafts.publishedAt))
  const byHandle = new Map(all.map((b) => [b.handle, b]))
  const last = async (channel: string, here: (bot: Bot | undefined) => Promise<boolean>) => {
    let newest: PublishingAccount['lastPost'] = null
    for (const row of published) {
      if (row.channel !== channel || !row.at || !(await here(byHandle.get(row.agent)))) continue
      const at = row.at.toISOString()
      if (!newest || at > newest.at) newest = { url: row.url, at }
    }
    return newest
  }
  const signIn = async (profile: string, site: CheckedSite) => {
    if (!deps.signedIn) return 'unknown' as const
    try {
      return (await deps.signedIn(profile, site)) ? ('ready' as const) : ('signed_out' as const)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'sign_in_check_failed',
          projectId,
          profile,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      return 'unknown' as const
    }
  }

  const accounts: PublishingAccount[] = []

  const others = deps.otherAccounts ?? []
  const xProfileOf = async (bot: Bot | undefined) =>
    bot ? xPostingProfile(bot, apiAccount, others) : null
  const ownOf = (bot: Bot | undefined) => (bot ? xOwnConnection(bot, others) : undefined)
  const connectionPosters: Use[] = []
  // The credential files belong to the instance; a project lists those its own bots sign in to.
  const ownPosters = new Map<string, Use[]>(
    others
      .filter((account) => team.some((bot) => bot.browserProfile === `x-${account}`))
      .map((account) => [account, []]),
  )
  const xProfiles = new Map<string, { first: string; bots: Use[] }>()
  for (const bot of team) {
    const posting = await xProfileOf(bot)
    const own = ownOf(bot)
    if (postsOnX(bot) && own) ownPosters.get(own)!.push({ name: bot.name, use: 'posts' })
    else if (postsOnX(bot) && !posting) connectionPosters.push({ name: bot.name, use: 'posts' })
    const profile = bot.browserProfile
    if (!profile || profileSite(profile) !== 'x') continue
    const entry = xProfiles.get(profile) ?? { first: bot.handle, bots: [] }
    if (postsOnX(bot) && posting) entry.bots.push({ name: bot.name, use: 'posts' })
    else if (bot.tools.includes('queue_x_post')) entry.bots.push({ name: bot.name, use: 'replies' })
    else entry.bots.push({ name: bot.name, use: 'browses' })
    xProfiles.set(profile, entry)
  }
  if (deps.xConnected || connectionPosters.length > 0) {
    accounts.push({
      platform: 'x',
      name: xConnection ? `@${xConnection}` : null,
      url: xConnection ? `https://x.com/${xConnection}` : null,
      via: 'connection',
      profile: null,
      bots: connectionPosters,
      status: xStatus,
      lastPost: await last('x', async (bot) => !ownOf(bot) && (await xProfileOf(bot)) === null),
      fixPath: xStatus === 'signed_out' || xStatus === 'not_connected' ? '/api/connect/x' : null,
    })
  }
  // Read from its credential file: whether X still takes its token shows on the first post.
  for (const [account, posters] of ownPosters) {
    accounts.push({
      platform: 'x',
      name: `@${account}`,
      url: `https://x.com/${account}`,
      via: 'connection',
      profile: null,
      bots: posters,
      status: 'ready',
      lastPost: await last('x', async (bot) => ownOf(bot) === account),
      fixPath: null,
    })
  }
  for (const [profile, entry] of xProfiles) {
    const status = await signIn(profile, 'x')
    const account = profileAccount(profile)
    accounts.push({
      platform: 'x',
      name: `@${account}`,
      url: `https://x.com/${account}`,
      via: 'browser',
      profile,
      bots: entry.bots,
      status,
      lastPost: await last('x', async (bot) => (await xProfileOf(bot)) === profile),
      fixPath: status === 'signed_out' ? deps.computerLink(projectId, entry.first) : null,
    })
  }

  const linkedinProfiles = new Map<string, { first: string; bots: Use[] }>()
  const linkedinConnectionPosters: Use[] = []
  for (const bot of team) {
    const profile = linkedinPostingProfile(bot.browserProfile)
    const use: Use = { name: bot.name, use: postsOnLinkedin(bot) ? 'posts' : 'browses' }
    if (profile) {
      const entry = linkedinProfiles.get(profile) ?? { first: bot.handle, bots: [] }
      entry.bots.push(use)
      linkedinProfiles.set(profile, entry)
    } else if (use.use === 'posts') linkedinConnectionPosters.push(use)
  }
  const page = project.linkedinPage
  for (const [profile, entry] of linkedinProfiles) {
    const status = await signIn(profile, 'linkedin')
    accounts.push({
      platform: 'linkedin',
      name: page ? project.name : profileAccount(profile),
      url: page ? linkedinPageUrl(page) : null,
      via: 'browser',
      profile,
      bots: entry.bots,
      status,
      lastPost: await last(
        'linkedin',
        async (bot) => linkedinPostingProfile(bot?.browserProfile) === profile,
      ),
      fixPath: status === 'signed_out' ? deps.computerLink(projectId, entry.first) : null,
    })
  }
  if (deps.linkedinConnected || linkedinConnectionPosters.length > 0) {
    accounts.push({
      platform: 'linkedin',
      name: null,
      url: null,
      via: 'connection',
      profile: null,
      bots: page ? [] : linkedinConnectionPosters,
      status: page ? 'blocked' : deps.linkedinConnected ? 'ready' : 'not_connected',
      lastPost: await last(
        'linkedin',
        async (bot) => linkedinPostingProfile(bot?.browserProfile) === null,
      ),
      fixPath: !page && !deps.linkedinConnected ? '/api/connect/linkedin' : null,
    })
  }

  const [article] = await db
    .select({ slug: articles.slug, at: drafts.publishedAt })
    .from(drafts)
    .innerJoin(articles, eq(articles.draftId, drafts.id))
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.channel, 'blog'),
        eq(drafts.status, 'published'),
        isNotNull(drafts.publishedAt),
      ),
    )
    .orderBy(desc(drafts.publishedAt))
    .limit(1)
  accounts.push({
    platform: 'blog',
    name: siteLabel(project.siteUrl),
    url: project.siteUrl,
    via: 'repository',
    profile: null,
    bots: team
      .filter((b) => b.tools.includes('write_article'))
      .map((b) => ({ name: b.name, use: 'posts' as const })),
    status: project.siteRepoName ? 'ready' : 'not_connected',
    lastPost: article?.at
      ? {
          url: article.slug ? blogArticleUrls(project.siteUrl, article.slug)[0]! : null,
          at: article.at.toISOString(),
        }
      : null,
    fixPath: null,
  })

  const choices = team.flatMap((bot) => {
    const profile = bot.browserProfile
    if (!postsOnX(bot) || !profile || profileSite(profile) !== 'x') return []
    const browserAccount = profileAccount(profile)
    if (browserAccount === xConnection) return []
    return [
      {
        handle: bot.handle,
        name: bot.name,
        browserAccount,
        withConnection: bot.postsWithXConnection,
      },
    ]
  })
  return { accounts, xConnection, choices }
}
