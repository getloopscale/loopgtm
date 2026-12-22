/**
 * The release agent: each new release of a repository the project follows becomes posts in the
 * approval queue. When a bot holds the `release-posts` task, it writes them for its own X account,
 * one post per change a user notices (`release-changes.ts`); otherwise each release becomes one X
 * post and one LinkedIn post written from the notes in the brand voice. Nothing here publishes; a
 * card goes out only after the owner approves it.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { bots, drafts, githubReleases, githubRepos } from '../db/schema'
import { xSpecialist } from '../social/article-summary'
import { queueSocialPosts, type SocialChannel } from '../social/drafts'

import { GitHubReadError, githubApi, type GitHubApi, type GitHubRelease } from './api'
import { queueReleaseChanges } from './release-changes'

/** A release older than this is not news any more: it is marked seen without posts. */
export const RELEASE_WINDOW_DAYS = 14
/** Releases written about per run across all repositories; the rest wait for the next run. */
const RELEASES_PER_RUN = 3
const CHANNELS: SocialChannel[] = ['x', 'linkedin']

export type ReleaseSeen = GitHubRelease

/**
 * The package a release tag belongs to: the part before the version in a monorepo tag
 * (`loopclaw@0.3.0` is `loopclaw`, `@loopzero/ui@1.0.0` is `@loopzero/ui`), and the empty name for
 * a plain version tag such as `v0.54.0`, which covers the whole repository.
 */
export function releasePackage(tag: string): string {
  const at = tag.lastIndexOf('@')
  return at > 0 ? tag.slice(0, at) : ''
}

/**
 * Whether the notes only say that dependencies were updated, as changesets writes for a package
 * that moved because another one did:
 *
 *     ### Patch Changes
 *     - Updated dependencies [cb621f9]
 *       - loopzero-agents@0.13.0
 */
function onlyUpdatesDependencies(notes: string | null): boolean {
  const lines = (notes ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
  return (
    lines.some((line) => line.startsWith('- Updated dependencies')) &&
    lines.every((line) => /^- (Updated dependencies\b.*|\S+@\d\S*)$/.test(line))
  )
}

/**
 * Which of a repository's releases to write about now. A release that only updated dependencies has
 * no news: it is set aside before the newest of each package is picked, so it never hides the one
 * before it. Only the newest new release of each package
 * becomes posts: a repository that shipped four versions in a day gets one set of posts, not four,
 * and the older ones are marked superseded. A monorepo tags each package on its own
 * (`loopzero@0.7.0`, `loopclaw@0.3.0`), so each package keeps its own newest release. Drafts and pre-releases are left alone, unmarked, so they still count
 * once they become a full release.
 */
export function releasesToWrite(releases: GitHubRelease[], seen: Set<number>, now: Date) {
  const since = now.getTime() - RELEASE_WINDOW_DAYS * 86_400_000
  const fresh = releases
    .filter((r) => !r.draft && !r.prerelease && r.published_at && !seen.has(r.id))
    .sort((a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!))
  const inWindow = fresh.filter((r) => Date.parse(r.published_at!) >= since)
  const recent = inWindow.filter((r) => !onlyUpdatesDependencies(r.body))
  const packages = new Set<string>()
  const write: GitHubRelease[] = []
  const superseded: GitHubRelease[] = []
  for (const r of recent) {
    const name = releasePackage(r.tag_name)
    if (packages.has(name)) superseded.push(r)
    else {
      packages.add(name)
      write.push(r)
    }
  }
  return {
    write,
    superseded,
    dependenciesOnly: inWindow.filter((r) => onlyUpdatesDependencies(r.body)),
    tooOld: fresh.filter((r) => Date.parse(r.published_at!) < since),
  }
}

type Deps = {
  api?: GitHubApi
  env?: NodeJS.ProcessEnv
  now?: Date
  /** Writes and queues the posts of one channel about one release; returns how many were queued. */
  queue?: typeof queueSocialPosts
  /** Writes and queues the releases bot's posts about one release; returns how many were queued. */
  changes?: typeof queueReleaseChanges
}

/**
 * The handle of the bot that writes the release posts: the first enabled bot holding the
 * `release-posts` task, such as Herald on its own updates account. Null when the team has none.
 */
export async function releasesBot(db: Database, projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ handle: bots.handle })
    .from(bots)
    .where(
      and(
        eq(bots.projectId, projectId),
        eq(bots.enabled, true),
        sql`${bots.tasks} @> '["release-posts"]'::jsonb`,
      ),
    )
    .orderBy(asc(bots.createdAt))
    .limit(1)
  return row?.handle ?? null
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
  const followed = await db.select().from(githubRepos).where(eq(githubRepos.projectId, projectId))
  if (!followed.length) return 'No GitHub repository is followed: add one in Setup.'
  const repos = followed.filter((repo) => repo.releasePosts)
  if (!repos.length) return 'Release posts are off for every repository the project follows.'

  // Release posts go to the releases bot's own account when the team has one (owner decision,
  // 2026-12-14); otherwise launches on X are the X specialist's (owner decision, 2026-12-11).
  const writer = await releasesBot(db, projectId)
  const specialist = writer ? null : await xSpecialist(db, projectId)
  let written = 0
  let cards = 0
  let quiet = 0
  // A repository GitHub cannot find (made private, renamed or deleted) is named in the result and
  // skipped, so it never stops the posts about the others. Any other refusal still fails the run.
  const missing: string[] = []
  for (const repo of repos) {
    let releases: Awaited<ReturnType<typeof api.releases>>
    try {
      releases = await api.releases(repo.fullName)
    } catch (error) {
      if (!(error instanceof GitHubReadError && error.status === 404)) throw error
      missing.push(repo.fullName)
      continue
    }
    const seen = await seenReleases(
      db,
      repo.id,
      releases.map((r) => r.id),
    )
    const { write, superseded, dependenciesOnly, tooOld } = releasesToWrite(releases, seen, now)
    const skipped = [
      ...tooOld.map((r) => ({ ...row(repo.id, r), draftedAt: now, outcome: 'too-old' as const })),
      ...superseded.map((r) => ({
        ...row(repo.id, r),
        draftedAt: now,
        outcome: 'superseded' as const,
      })),
      ...dependenciesOnly.map((r) => ({
        ...row(repo.id, r),
        draftedAt: now,
        outcome: 'internal' as const,
      })),
    ]
    if (skipped.length) await db.insert(githubReleases).values(skipped).onConflictDoNothing()
    for (const release of write) {
      // The cap counts each release, so a monorepo tagging many packages at once still stops at
      // it; the rest are not marked as seen and come in the next runs.
      if (written >= RELEASES_PER_RUN) break
      const input = {
        repo: repo.fullName,
        tag: release.tag_name,
        name: release.name,
        url: release.html_url,
        notes: release.body ?? '',
        description: null,
      }
      let outcome: 'posts' | 'internal' = 'posts'
      if (writer) {
        // A run that failed after queueing is retried without writing the posts twice.
        if (!(await releaseHasCards(db, projectId, writer, release.html_url))) {
          const queued = await (deps.changes ?? queueReleaseChanges)(db, projectId, {
            release: input,
            agent: writer,
            signal,
          })
          cards += queued
          if (!queued) {
            outcome = 'internal'
            quiet++
          }
        }
      } else {
        const done = await channelsWithCards(db, projectId, release.html_url)
        for (const channel of CHANNELS.filter((c) => !done.has(c))) {
          cards += await queue(db, projectId, channel, {
            signal,
            now,
            agent: channel === 'x' && specialist ? specialist : 'releases',
            release: input,
          })
        }
      }
      await db
        .insert(githubReleases)
        .values({ ...row(repo.id, release), draftedAt: new Date(), outcome })
        .onConflictDoNothing()
      written++
    }
    if (written >= RELEASES_PER_RUN) break
  }
  const notFound = missing.length
    ? ` GitHub could not find ${missing.join(', ')}: it may be private, renamed or deleted.`
    : ''
  if (!written) return `No new release to write about.${notFound}`
  if (!cards && quiet === written) {
    return `${quiet} new ${quiet === 1 ? 'release had' : 'releases had'} no change a user notices, so no post.${notFound}`
  }
  const internal = quiet
    ? ` ${quiet} ${quiet === 1 ? 'release had' : 'releases had'} no change a user notices, so no post.`
    : ''
  return `Queued ${cards} ${cards === 1 ? 'post' : 'posts'} about ${written - quiet} ${written - quiet === 1 ? 'release' : 'releases'} for approval.${internal}${notFound}`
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

/** Whether the releases bot already queued a post about this release. */
async function releaseHasCards(db: Database, projectId: string, agent: string, url: string) {
  const [row] = await db
    .select({ id: drafts.id })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.agent, agent),
        sql`${drafts.payload}->>'release' = ${url}`,
      ),
    )
    .limit(1)
  return Boolean(row)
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
