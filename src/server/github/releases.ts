/**
 * The release agent: each new release of a repository the project follows becomes one X post and
 * one LinkedIn post in the approval queue, written from the release notes in the brand voice. One
 * piece of work, many posts, the same idea a team uses when it cuts one long video into clips.
 * Nothing here publishes; a card goes out only after the owner approves it.
 */
import { and, eq, inArray, sql } from 'drizzle-orm'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { drafts, githubReleases, githubRepos } from '../db/schema'
import { xSpecialist } from '../social/article-summary'
import { queueSocialPosts, type SocialChannel } from '../social/drafts'

import { githubApi, type GitHubApi, type GitHubRelease } from './api'

/** A release older than this is not news any more: it is marked seen without posts. */
export const RELEASE_WINDOW_DAYS = 14
/** Releases written about per run across all repositories; the rest wait for the next run. */
const RELEASES_PER_RUN = 3
const CHANNELS: SocialChannel[] = ['x', 'linkedin']

export type ReleaseSeen = GitHubRelease

/**
 * Which of a repository's releases to write about now. Only the newest new release becomes posts:
 * a repository that shipped four versions in a day gets one pair of posts, not four, and the older
 * ones are marked superseded. Drafts and pre-releases are left alone, unmarked, so they still count
 * once they become a full release.
 */
export function releasesToWrite(releases: GitHubRelease[], seen: Set<number>, now: Date) {
  const since = now.getTime() - RELEASE_WINDOW_DAYS * 86_400_000
  const fresh = releases
    .filter((r) => !r.draft && !r.prerelease && r.published_at && !seen.has(r.id))
    .sort((a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!))
  const recent = fresh.filter((r) => Date.parse(r.published_at!) >= since)
  return {
    write: recent.slice(0, 1),
    superseded: recent.slice(1),
    tooOld: fresh.filter((r) => Date.parse(r.published_at!) < since),
  }
}

type Deps = {
  api?: GitHubApi
  env?: NodeJS.ProcessEnv
  now?: Date
  /** Writes and queues the posts of one channel about one release; returns how many were queued. */
  queue?: typeof queueSocialPosts
}

/** Puts posts about the new releases of the project's repositories in the approval queue. */
export async function runReleasePosts(
  projectId: string,
  { db, signal }: TaskContext,
  deps: Deps = {},
): Promise<string> {
  const now = deps.now ?? new Date()
  const api = deps.api ?? githubApi({ token: (deps.env ?? process.env).GITHUB_TOKEN })
  const queue = deps.queue ?? queueSocialPosts
  const repos = await db.select().from(githubRepos).where(eq(githubRepos.projectId, projectId))
  if (!repos.length) return 'No GitHub repository is followed: add one in Setup.'

  // Launches on X are the X specialist's when the team has one (owner decision, 2026-12-11).
  const specialist = await xSpecialist(db, projectId)
  let written = 0
  let cards = 0
  for (const repo of repos) {
    const releases = await api.releases(repo.fullName)
    const seen = await seenReleases(
      db,
      repo.id,
      releases.map((r) => r.id),
    )
    const { write, superseded, tooOld } = releasesToWrite(releases, seen, now)
    const skipped = [
      ...tooOld.map((r) => ({ ...row(repo.id, r), draftedAt: now, outcome: 'too-old' as const })),
      ...superseded.map((r) => ({
        ...row(repo.id, r),
        draftedAt: now,
        outcome: 'superseded' as const,
      })),
    ]
    if (skipped.length) await db.insert(githubReleases).values(skipped).onConflictDoNothing()
    for (const release of write) {
      const done = await channelsWithCards(db, projectId, release.html_url)
      for (const channel of CHANNELS.filter((c) => !done.has(c))) {
        cards += await queue(db, projectId, channel, {
          signal,
          now,
          agent: channel === 'x' && specialist ? specialist : 'releases',
          release: {
            repo: repo.fullName,
            tag: release.tag_name,
            name: release.name,
            url: release.html_url,
            notes: release.body ?? '',
            description: null,
          },
        })
      }
      await db
        .insert(githubReleases)
        .values({ ...row(repo.id, release), draftedAt: new Date(), outcome: 'posts' })
        .onConflictDoNothing()
      written++
    }
    if (written >= RELEASES_PER_RUN) break
  }
  if (!written) return 'No new release to write about.'
  return `Queued ${cards} ${cards === 1 ? 'post' : 'posts'} about ${written} ${written === 1 ? 'release' : 'releases'} for approval.`
}

function row(repoId: string, release: GitHubRelease) {
  return {
    repoId,
    releaseId: release.id,
    tag: release.tag_name,
    url: release.html_url,
    publishedAt: new Date(release.published_at!),
  }
}

async function seenReleases(db: Database, repoId: string, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set()
  const rows = await db
    .select({ id: githubReleases.releaseId })
    .from(githubReleases)
    .where(and(eq(githubReleases.repoId, repoId), inArray(githubReleases.releaseId, ids)))
  return new Set(rows.map((r) => r.id))
}

/**
 * The channels that already have a card about this release. A run that failed between the X and the
 * LinkedIn post is retried without a second X card.
 */
async function channelsWithCards(db: Database, projectId: string, url: string) {
  const rows = await db
    .select({ channel: drafts.channel })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.agent, 'releases'),
        sql`${drafts.payload}->>'release' = ${url}`,
      ),
    )
  return new Set(rows.map((r) => r.channel))
}
