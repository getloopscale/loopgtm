/**
 * The GitHub repositories a project follows and their daily numbers: stars and forks for everyone,
 * views, clones and referring sites when the token may read traffic. GitHub keeps traffic for 14
 * days, so the daily read is what turns it into a history.
 */
import { and, asc, desc, eq, gte, isNull, or } from 'drizzle-orm'

import type { Database } from '../db'
import { automationRules, githubReferrers, githubRepoDays, githubRepos } from '../db/schema'

import type { GitHubRepoView } from '../../shared/panel'

import { GitHubReadError, githubApi, repoName, type GitHubApi } from './api'
import { GitHubAppError, githubAppFromEnv, type GitHubApp } from './app'

/** Repositories one project may follow; enough for a whole organization of products. */
export const MAX_REPOS = 50

export class GitHubRepoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GitHubRepoError'
  }
}

/** Follows the repositories named, as `owner/name` or by address. Every name must be valid. */
export async function followRepos(db: Database, projectId: string, names: string[]) {
  const parsed = names.map((name) => ({ name, repo: repoName(name) }))
  const invalid = parsed.filter((p) => !p.repo).map((p) => p.name)
  if (invalid.length) {
    throw new GitHubRepoError(`Not a GitHub repository (owner/name): ${invalid.join(', ')}`)
  }
  const current = await db
    .select({ fullName: githubRepos.fullName })
    .from(githubRepos)
    .where(eq(githubRepos.projectId, projectId))
  const wanted = [...new Set(parsed.map((p) => p.repo!))].filter(
    (repo) => !current.some((c) => c.fullName === repo),
  )
  if (current.length + wanted.length > MAX_REPOS) {
    throw new GitHubRepoError(`A project follows at most ${MAX_REPOS} repositories`)
  }
  if (wanted.length) {
    await db
      .insert(githubRepos)
      .values(wanted.map((fullName) => ({ projectId, fullName })))
      .onConflictDoNothing()
  }
  return { added: wanted }
}

/** Stops following a repository; its stored numbers go with it. False when it was not followed. */
export async function unfollowRepo(db: Database, projectId: string, repoId: string) {
  const removed = await db
    .delete(githubRepos)
    .where(and(eq(githubRepos.projectId, projectId), eq(githubRepos.id, repoId)))
    .returning({ id: githubRepos.id })
  return removed.length > 0
}

/** Turns the posts about a repository's releases on or off. False when it is not followed. */
export async function setReleasePosts(
  db: Database,
  projectId: string,
  repoId: string,
  releasePosts: boolean,
) {
  const changed = await db
    .update(githubRepos)
    .set({ releasePosts })
    .where(and(eq(githubRepos.projectId, projectId), eq(githubRepos.id, repoId)))
    .returning({ id: githubRepos.id })
  return changed.length > 0
}

/**
 * The projects that follow a repository, by its lower case `owner/name`, and want posts about its
 * releases: one that paused the `releases` automation, or the posts of this repository, gets none
 * from the webhook either.
 */
export async function projectsFollowing(db: Database, fullName: string): Promise<string[]> {
  const rows = await db
    .select({ projectId: githubRepos.projectId })
    .from(githubRepos)
    .leftJoin(
      automationRules,
      and(
        eq(automationRules.projectId, githubRepos.projectId),
        eq(automationRules.agent, 'releases'),
      ),
    )
    .where(
      and(
        eq(githubRepos.fullName, fullName),
        eq(githubRepos.releasePosts, true),
        or(isNull(automationRules.id), eq(automationRules.enabled, true)),
      ),
    )
  return rows.map((r) => r.projectId)
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10)

/**
 * Reads today's numbers of every followed repository of every project. A repository GitHub cannot
 * read is reported in the result and the others go on; the run fails only when none was read.
 */
export async function readGitHubMetrics(
  db: Database,
  deps: {
    api?: GitHubApi
    env?: NodeJS.ProcessEnv
    now?: Date
    /** LoopGTM's GitHub App, whose token reads traffic; from the environment by default. */
    app?: GitHubApp | null
    /** Builds the reader for a token; the real GitHub by default. */
    apiFor?: (token: string) => GitHubApi
  } = {},
): Promise<string> {
  const now = deps.now ?? new Date()
  const env = deps.env ?? process.env
  const api = deps.api ?? githubApi({ token: env.GITHUB_TOKEN })
  const app = deps.app === undefined ? githubAppFromEnv(env) : deps.app
  /**
   * Traffic needs write access and the Administration read permission. The App's token for the
   * repository carries them once the App asks for them; without an App, GITHUB_TOKEN is tried.
   */
  const trafficApi = async (fullName: string): Promise<GitHubApi> => {
    if (!app) return api
    const [owner, name] = fullName.split('/') as [string, string]
    try {
      const token = await app.repoToken(owner, name)
      return (deps.apiFor ?? ((t) => githubApi({ token: t })))(token)
    } catch (error) {
      if (!(error instanceof GitHubAppError)) throw error
      throw new GitHubReadError(
        `LoopGTM's GitHub App cannot read ${fullName}: ${error.message}`,
        error.status ?? 0,
      )
    }
  }
  const repos = await db.select().from(githubRepos).orderBy(asc(githubRepos.fullName))
  if (!repos.length) return 'No GitHub repository is followed.'
  const today = dayOf(now)
  const failed: string[] = []
  let traffic = 0
  for (const repo of repos) {
    let counts: { stars: number; forks: number }
    try {
      counts = await api.counts(repo.fullName)
    } catch (error) {
      if (!(error instanceof GitHubReadError)) throw error
      failed.push(`${repo.fullName}: ${error.message}`)
      continue
    }
    await upsertDay(db, repo.id, today, counts)
    try {
      const reader = await trafficApi(repo.fullName)
      const [views, clones, referrers] = await Promise.all([
        reader.views(repo.fullName),
        reader.clones(repo.fullName),
        reader.referrers(repo.fullName),
      ])
      const days = new Set([...views.map((v) => v.day), ...clones.map((c) => c.day)])
      for (const day of days) {
        const v = views.find((x) => x.day === day)
        const c = clones.find((x) => x.day === day)
        await upsertDay(db, repo.id, day, {
          views: v?.count ?? 0,
          viewers: v?.uniques ?? 0,
          clones: c?.count ?? 0,
          cloners: c?.uniques ?? 0,
        })
      }
      await db
        .delete(githubReferrers)
        .where(and(eq(githubReferrers.repoId, repo.id), eq(githubReferrers.day, today)))
      if (referrers.length) {
        await db
          .insert(githubReferrers)
          .values(referrers.map((r) => ({ repoId: repo.id, day: today, ...r })))
      }
      await db.update(githubRepos).set({ trafficError: null }).where(eq(githubRepos.id, repo.id))
      traffic++
    } catch (error) {
      if (!(error instanceof GitHubReadError)) throw error
      await db
        .update(githubRepos)
        .set({ trafficError: error.message })
        .where(eq(githubRepos.id, repo.id))
    }
  }
  const read = repos.length - failed.length
  if (!read) throw new Error(`No GitHub repository could be read: ${failed.join('; ')}`)
  return [
    `Read ${read} of ${repos.length} GitHub ${repos.length === 1 ? 'repository' : 'repositories'}, ${traffic} with traffic.`,
    ...failed,
  ].join(' ')
}

async function upsertDay(
  db: Database,
  repoId: string,
  day: string,
  values: Partial<Omit<typeof githubRepoDays.$inferInsert, 'repoId' | 'day'>>,
) {
  await db
    .insert(githubRepoDays)
    .values({ repoId, day, ...values })
    .onConflictDoUpdate({
      target: [githubRepoDays.repoId, githubRepoDays.day],
      set: { ...values, recordedAt: new Date() },
    })
}

export type RepoSummary = GitHubRepoView

/** Each followed repository with its latest stars and its last 7 days, for the panel. */
export async function repoSummaries(
  db: Database,
  projectId: string,
  now = new Date(),
): Promise<RepoSummary[]> {
  const repos = await db
    .select()
    .from(githubRepos)
    .where(eq(githubRepos.projectId, projectId))
    .orderBy(asc(githubRepos.fullName))
  const weekAgo = dayOf(new Date(now.getTime() - 7 * 86_400_000))
  const out: RepoSummary[] = []
  for (const repo of repos) {
    const days = await db
      .select()
      .from(githubRepoDays)
      .where(and(eq(githubRepoDays.repoId, repo.id), gte(githubRepoDays.day, weekAgo)))
      .orderBy(desc(githubRepoDays.day))
    const withStars = days.filter((d) => d.stars !== null)
    const latest = withStars[0]?.stars ?? null
    const oldest = withStars.at(-1)
    const traffic = days.filter((d) => d.day > weekAgo && d.views !== null)
    const sum = (key: 'views' | 'viewers' | 'clones') =>
      traffic.length ? traffic.reduce((total, d) => total + (d[key] ?? 0), 0) : null
    const [lastRead] = await db
      .select({ day: githubReferrers.day })
      .from(githubReferrers)
      .where(eq(githubReferrers.repoId, repo.id))
      .orderBy(desc(githubReferrers.day))
      .limit(1)
    const referrers = lastRead
      ? await db
          .select({
            referrer: githubReferrers.referrer,
            views: githubReferrers.views,
            viewers: githubReferrers.viewers,
          })
          .from(githubReferrers)
          .where(and(eq(githubReferrers.repoId, repo.id), eq(githubReferrers.day, lastRead.day)))
          .orderBy(desc(githubReferrers.views))
      : []
    out.push({
      id: repo.id,
      fullName: repo.fullName,
      stars: latest,
      starsWeek:
        latest !== null && oldest && oldest.day === weekAgo ? latest - (oldest.stars ?? 0) : null,
      views: sum('views'),
      viewers: sum('viewers'),
      clones: sum('clones'),
      referrers,
      trafficError: repo.trafficError,
      releasePosts: repo.releasePosts,
    })
  }
  return out
}
