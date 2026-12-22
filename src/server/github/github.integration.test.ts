import { GitHubAppNotInstalledError } from './app'
import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { saveAutomation } from '../automations/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { queueSocialPosts } from '../social/drafts'

import { GitHubReadError, TRAFFIC_PERMISSION, type GitHubApi, type GitHubRelease } from './api'
import { queueReleaseChanges, type GenerateChanges } from './release-changes'
import { runReleasePosts } from './releases'
import {
  followRepos,
  GitHubRepoError,
  projectsFollowing,
  readGitHubMetrics,
  repoSummaries,
  setReleasePosts,
  unfollowRepo,
} from './store'
import { acceptsStory, STORY } from '../story/story-fixture'

const url = process.env.DATABASE_URL
const now = new Date('2026-12-09T12:00:00Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()

const release = (
  id: number,
  published: string,
  extra: Partial<GitHubRelease> = {},
): GitHubRelease => ({
  id,
  tag_name: `v1.${id}.0`,
  name: `1.${id}.0`,
  html_url: `https://github.com/acme/tool/releases/tag/v1.${id}.0`,
  body: `Adds feature ${id}.`,
  draft: false,
  prerelease: false,
  published_at: published,
  ...extra,
})

function fakeApi(overrides: Partial<GitHubApi> = {}): GitHubApi {
  return {
    releases: async () => [],
    counts: async () => ({ stars: 10, forks: 1 }),
    views: async () => [],
    clones: async () => [],
    referrers: async () => [],
    ...overrides,
  }
}

describe.skipIf(!url)('GitHub repositories of a project in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  let project: string
  const projects: string[] = []
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  // Each test gets its own project that already follows acme/tool and has a strategy written.
  beforeEach(async () => {
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'Releases', siteUrl: `https://releases-${crypto.randomUUID()}.example/` })
      .returning()
    project = row!.id
    projects.push(project)
    await db.insert(schema.documents).values([
      {
        projectId: project,
        kind: 'content-strategy',
        state: 'ready',
        content: 'Talk about releases.',
      },
      { projectId: project, kind: 'brand-voice', state: 'ready', content: 'Plain words.' },
    ])
    await followRepos(db, project, ['acme/tool'])
  })

  afterAll(async () => {
    for (const id of projects) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('follows repositories by name or address, once each, and refuses a name that is not one', async () => {
    expect(
      await followRepos(db, project, ['Acme/Tool', 'https://github.com/acme/tool', 'acme/other']),
    ).toEqual({ added: ['acme/other'] })
    await expect(followRepos(db, project, ['not a repo'])).rejects.toBeInstanceOf(GitHubRepoError)
    const other = (await repoSummaries(db, project)).find((r) => r.fullName === 'acme/other')!
    expect(await unfollowRepo(db, project, other.id)).toBe(true)
    expect((await repoSummaries(db, project)).map((r) => r.fullName)).toEqual(['acme/tool'])
  })

  it('names the projects that follow a repository, so a release webhook reaches each of them', async () => {
    expect(await projectsFollowing(db, 'acme/tool')).toContain(project)
    expect(await projectsFollowing(db, 'acme/nobody-follows-this')).toEqual([])
  })

  it('leaves out a project whose release posts are paused, until they are on again', async () => {
    const rule = {
      projectId: project,
      agent: 'releases',
      channel: 'none',
      schedule: null,
      timezone: 'UTC',
    }
    await saveAutomation(db, { ...rule, enabled: false })
    expect(await projectsFollowing(db, 'acme/tool')).not.toContain(project)

    await saveAutomation(db, { ...rule, enabled: true })
    expect(await projectsFollowing(db, 'acme/tool')).toContain(project)
  })

  it('turns a new release into one X and one LinkedIn card, only once', async () => {
    const generate = vi.fn(async (prompt: { system: string; message: string }) => {
      expect(prompt.message).toContain('Adds feature 7.')
      const tags = prompt.system.includes('LinkedIn agent') ? ' #tools #release' : ''
      return [
        {
          posts: [`Feature 7 is out.${tags}`],
          story: STORY,
          rationale: 'Release v1.7.0 of acme/tool',
        },
      ]
    })
    const queue: typeof queueSocialPosts = (database, id, channel, deps) =>
      queueSocialPosts(database, id, channel, { ...deps, generate, review: acceptsStory })
    const api = fakeApi({
      releases: async () => [
        release(7, daysAgo(1)),
        release(6, daysAgo(30)),
        release(8, daysAgo(0), { prerelease: true }),
      ],
    })
    expect(await runReleasePosts(project, ctx(), { api, now, queue })).toBe(
      'Queued 2 posts about 1 release for approval.',
    )
    expect(await runReleasePosts(project, ctx(), { api, now, queue })).toBe(
      'No new release to write about.',
    )
    const cards = await db
      .select()
      .from(schema.drafts)
      .where(and(eq(schema.drafts.projectId, project), eq(schema.drafts.agent, 'releases')))
    expect(cards.map((c) => c.channel).sort()).toEqual(['linkedin', 'x'])
    const notes = 'https://github.com/acme/tool/releases/tag/v1.7.0'
    for (const card of cards) expect(card.status).toBe('draft')
    // X carries the notes in the thread; LinkedIn in the first comment, never in the body.
    expect(cards.find((c) => c.channel === 'x')!.body).toContain(notes)
    expect(cards.find((c) => c.channel === 'linkedin')!.payload).toMatchObject({ comment: notes })
    const [repo] = await db
      .select()
      .from(schema.githubRepos)
      .where(eq(schema.githubRepos.projectId, project))
    const seen = await db
      .select()
      .from(schema.githubReleases)
      .where(eq(schema.githubReleases.repoId, repo!.id))
    expect(seen.map((r) => [r.tag, r.outcome]).sort()).toEqual([
      ['v1.6.0', 'too-old'],
      ['v1.7.0', 'posts'],
    ])
  })

  it('writes about at most 3 releases a run, even when one monorepo tags many packages at once', async () => {
    const queued: string[] = []
    const queue: typeof queueSocialPosts = async (_db, _id, channel, deps) => {
      queued.push(`${deps.release!.tag} ${channel}`)
      return 1
    }
    const packages = ['a', 'b', 'c', 'd', 'e'].map((name, i) =>
      release(20 + i, daysAgo(1), { tag_name: `pkg-${name}@0.2.0`, name: `pkg-${name}@0.2.0` }),
    )
    const api = fakeApi({ releases: async () => packages })

    await runReleasePosts(project, ctx(), { api, now, queue })
    expect(new Set(queued.map((q) => q.split(' ')[0])).size).toBe(3)

    await runReleasePosts(project, ctx(), { api, now, queue })
    expect(new Set(queued.map((q) => q.split(' ')[0])).size).toBe(5)
  })

  it('keeps writing about the other repositories when GitHub cannot find one', async () => {
    await followRepos(db, project, ['acme/gone'])
    const queue: typeof queueSocialPosts = (database, id, channel, deps) =>
      queueSocialPosts(database, id, channel, {
        ...deps,
        review: acceptsStory,
        generate: async () => [
          {
            posts: [`Feature 5 is out.${channel === 'linkedin' ? ' #a #b' : ''}`],
            story: STORY,
            rationale: 'v1.5.0',
          },
        ],
      })
    const api = fakeApi({
      releases: async (repo) => {
        if (repo === 'acme/gone') throw new GitHubReadError('GitHub answered 404', 404)
        return [release(5, daysAgo(1))]
      },
    })
    expect(await runReleasePosts(project, ctx(), { api, now, queue })).toBe(
      'Queued 2 posts about 1 release for approval. GitHub could not find acme/gone: it may be private, renamed or deleted.',
    )
  })

  it('writes no post about a repository whose release posts are off, and still reads its numbers', async () => {
    const tool = (await repoSummaries(db, project)).find((r) => r.fullName === 'acme/tool')!
    expect(tool.releasePosts).toBe(true)
    expect(await setReleasePosts(db, project, tool.id, false)).toBe(true)
    try {
      const asked: string[] = []
      const api = fakeApi({
        releases: async (repo) => {
          asked.push(repo)
          return []
        },
      })
      await runReleasePosts(project, ctx(), { api, now })
      expect(asked).not.toContain('acme/tool')
      expect(await projectsFollowing(db, 'acme/tool')).not.toContain(project)
      const after = await repoSummaries(db, project)
      expect(after.find((r) => r.id === tool.id)?.releasePosts).toBe(false)
    } finally {
      await setReleasePosts(db, project, tool.id, true)
    }
    expect(await projectsFollowing(db, 'acme/tool')).toContain(project)
  })

  it('still fails the run when GitHub refuses for another reason', async () => {
    const api = fakeApi({
      releases: async () => {
        throw new GitHubReadError('GitHub answered 503', 503)
      },
    })
    await expect(runReleasePosts(project, ctx(), { api, now })).rejects.toThrow('503')
  })

  it('does not write the X card again when only the LinkedIn card failed', async () => {
    let calls = 0
    const queue: typeof queueSocialPosts = async (database, id, channel, deps) => {
      calls++
      if (channel === 'linkedin' && calls === 2) throw new Error('model timed out')
      return queueSocialPosts(database, id, channel, {
        ...deps,
        review: acceptsStory,
        generate: async () => [
          {
            posts: [`${channel} about 9${channel === 'linkedin' ? ' #a #b' : ''}`],
            story: STORY,
            rationale: 'v1.9.0',
          },
        ],
      })
    }
    const api = fakeApi({ releases: async () => [release(9, daysAgo(1))] })
    await expect(runReleasePosts(project, ctx(), { api, now, queue })).rejects.toThrow(
      'model timed out',
    )
    await runReleasePosts(project, ctx(), { api, now, queue })
    const cards = await db
      .select({ channel: schema.drafts.channel })
      .from(schema.drafts)
      .where(and(eq(schema.drafts.projectId, project), eq(schema.drafts.channel, 'x')))
    expect(cards).toHaveLength(1)
  })

  it("puts the X card of a release under the team's X specialist, and the LinkedIn card under the release agent", async () => {
    await db.insert(schema.bots).values({
      projectId: project,
      handle: 'talon',
      name: 'Talon',
      stage: 'content',
      role: 'X',
      voice: 'Plain.',
      instructions: 'Own X.',
      tools: ['queue_x_post'],
      tasks: [],
    })
    const queue: typeof queueSocialPosts = (database, id, channel, deps) =>
      queueSocialPosts(database, id, channel, {
        ...deps,
        review: acceptsStory,
        generate: async () => [
          {
            posts: [`${channel} about 10${channel === 'linkedin' ? ' #a #b' : ''}`],
            story: STORY,
            rationale: 'v1.10.0',
          },
        ],
      })
    const api = fakeApi({ releases: async () => [release(10, daysAgo(0))] })
    await runReleasePosts(project, ctx(), { api, now, queue })
    const cards = await db
      .select({ channel: schema.drafts.channel, agent: schema.drafts.agent })
      .from(schema.drafts)
      .where(
        and(
          eq(schema.drafts.projectId, project),
          sql`${schema.drafts.payload}->>'release' like '%v1.10.0'`,
        ),
      )
    expect(cards.sort((a, b) => a.channel.localeCompare(b.channel))).toEqual([
      { channel: 'linkedin', agent: 'releases' },
      { channel: 'x', agent: 'talon' },
    ])
  })

  describe('with a releases bot on the team', () => {
    const herald = () =>
      db.insert(schema.bots).values({
        projectId: project,
        handle: 'herald',
        name: 'Herald',
        stage: 'content',
        role: 'Updates',
        voice: 'Plain.',
        instructions: 'Post releases.',
        tools: [],
        tasks: ['release-posts'],
        browserProfile: 'x-acmedevs',
      })
    const releaseCards = () =>
      db
        .select({
          channel: schema.drafts.channel,
          agent: schema.drafts.agent,
          body: schema.drafts.body,
          payload: schema.drafts.payload,
        })
        .from(schema.drafts)
        .where(eq(schema.drafts.projectId, project))
    const notes = (id: number) => `https://github.com/acme/tool/releases/tag/v1.${id}.0`

    it('posts one X card per change a user notices, under the bot, with the link as the first reply', async () => {
      await herald()
      const generate = vi.fn<GenerateChanges>(async (prompt) => {
        expect(prompt.message).toContain('Adds feature 11.')
        return [
          { post: 'The CLI now deploys from a tag.', story: STORY, rationale: 'Adds feature 11.' },
          { post: 'Logs now show the run id.', story: STORY, rationale: 'Adds feature 11.' },
        ]
      })
      const changes: typeof queueReleaseChanges = (database, id, deps) =>
        queueReleaseChanges(database, id, { ...deps, generate, review: acceptsStory })
      const queue = vi.fn<typeof queueSocialPosts>()
      const api = fakeApi({ releases: async () => [release(11, daysAgo(0))] })

      expect(await runReleasePosts(project, ctx(), { api, now, queue, changes })).toBe(
        'Queued 2 posts about 1 release for approval.',
      )

      const cards = await releaseCards()
      expect(cards.map((c) => [c.channel, c.agent, c.body]).sort()).toEqual([
        ['x', 'herald', `Logs now show the run id.\n\n---\n\n${notes(11)}`],
        ['x', 'herald', `The CLI now deploys from a tag.\n\n---\n\n${notes(11)}`],
      ])
      for (const card of cards) expect(card.payload).toMatchObject({ release: notes(11) })
      // No LinkedIn card and no card under the generic release agent.
      expect(queue).not.toHaveBeenCalled()
    })

    it('posts nothing about a release that changed nothing a user notices, and does not ask again', async () => {
      await herald()
      const generate = vi.fn<GenerateChanges>(async () => [])
      const changes: typeof queueReleaseChanges = (database, id, deps) =>
        queueReleaseChanges(database, id, { ...deps, generate, review: acceptsStory })
      const api = fakeApi({ releases: async () => [release(12, daysAgo(0))] })

      expect(await runReleasePosts(project, ctx(), { api, now, changes })).toBe(
        '1 new release had no change a user notices, so no post.',
      )
      expect(await runReleasePosts(project, ctx(), { api, now, changes })).toBe(
        'No new release to write about.',
      )

      expect(await releaseCards()).toEqual([])
      expect(generate).toHaveBeenCalledOnce()
      const [repo] = await db
        .select()
        .from(schema.githubRepos)
        .where(eq(schema.githubRepos.projectId, project))
      const seen = await db
        .select({ outcome: schema.githubReleases.outcome })
        .from(schema.githubReleases)
        .where(eq(schema.githubReleases.repoId, repo!.id))
      expect(seen).toEqual([{ outcome: 'internal' }])
    })

    it('refuses a change post that carries the link, so the link only goes as the reply', async () => {
      await herald()
      const changes: typeof queueReleaseChanges = (database, id, deps) =>
        queueReleaseChanges(database, id, {
          ...deps,
          review: acceptsStory,
          generate: async () => [
            { post: `The CLI now deploys from a tag: ${notes(13)}`, story: STORY, rationale: 'x' },
          ],
        })
      const api = fakeApi({ releases: async () => [release(13, daysAgo(0))] })

      await expect(runReleasePosts(project, ctx(), { api, now, changes })).rejects.toThrow(
        'The post carries no link',
      )
      expect(await releaseCards()).toEqual([])
    })

    it('does not write the posts again when a run failed after queueing them', async () => {
      await herald()
      await db.insert(schema.drafts).values({
        projectId: project,
        agent: 'herald',
        channel: 'x',
        body: 'Already written.',
        payload: { release: notes(14) },
      })
      const generate = vi.fn<GenerateChanges>(async () => [])
      const changes: typeof queueReleaseChanges = (database, id, deps) =>
        queueReleaseChanges(database, id, { ...deps, generate, review: acceptsStory })
      const api = fakeApi({ releases: async () => [release(14, daysAgo(0))] })

      await runReleasePosts(project, ctx(), { api, now, changes })

      expect(generate).not.toHaveBeenCalled()
      expect(await releaseCards()).toHaveLength(1)
    })
  })

  it('stores stars, daily traffic and referrers, and shows the last 7 days', async () => {
    const api = fakeApi({
      counts: async () => ({ stars: 42, forks: 3 }),
      views: async () => [
        { day: '2026-12-07', count: 30, uniques: 12 },
        { day: '2026-12-08', count: 10, uniques: 5 },
      ],
      clones: async () => [{ day: '2026-12-08', count: 4, uniques: 2 }],
      referrers: async () => [{ referrer: 'news.ycombinator.com', views: 25, viewers: 20 }],
    })
    expect(await readGitHubMetrics(db, { api, now, app: null })).toMatch(/^Read (\d+) of \1 GitHub/)
    const [summary] = await repoSummaries(db, project, now)
    expect(summary).toMatchObject({
      fullName: 'acme/tool',
      stars: 42,
      views: 40,
      viewers: 17,
      clones: 4,
      referrers: [{ referrer: 'news.ycombinator.com', views: 25, viewers: 20 }],
      trafficError: null,
    })
  })

  it('keeps the stars and says what is missing when the token cannot read traffic', async () => {
    const denied = async () => {
      throw new GitHubReadError(`${TRAFFIC_PERMISSION}. GitHub answered 403`, 403)
    }
    const api = fakeApi({
      counts: async () => ({ stars: 43, forks: 3 }),
      views: denied,
      clones: denied,
      referrers: denied,
    })
    await readGitHubMetrics(db, { api, now, app: null })
    const [summary] = await repoSummaries(db, project, now)
    expect(summary!.stars).toBe(43)
    expect(summary!.trafficError).toMatch(/Administration read permission/)
  })
  it("reads traffic with the GitHub App's token for the repository when the App is set up", async () => {
    const tokens: string[] = []
    const app = {
      slug: 'loopgtm',
      installUrl: 'https://github.com/apps/loopgtm/installations/new',
      repoToken: async (owner: string, repo: string) => {
        tokens.push(`${owner}/${repo}`)
        return 'app-token'
      },
      reachableRepos: async () => ({ repos: [], truncated: false }),
    }
    const denied = async () => {
      throw new GitHubReadError(`${TRAFFIC_PERMISSION}. GitHub answered 403`, 403)
    }
    const api = fakeApi({
      counts: async () => ({ stars: 44, forks: 3 }),
      views: denied,
      clones: denied,
      referrers: denied,
    })
    const byApp = fakeApi({
      views: async () => [{ day: '2026-12-08', count: 9, uniques: 6 }],
      clones: async () => [],
      referrers: async () => [],
    })
    const readers: string[] = []
    await readGitHubMetrics(db, {
      api,
      now,
      app,
      apiFor: (token) => {
        readers.push(token)
        return byApp
      },
    })
    const [summary] = await repoSummaries(db, project, now)
    expect(tokens).toContain('acme/tool')
    expect(readers).toContain('app-token')
    expect(summary).toMatchObject({ stars: 44, trafficError: null })
    expect(summary!.views).toBeGreaterThanOrEqual(9)
  })

  it('says the App cannot reach a repository it is not installed on, and keeps the stars', async () => {
    const app = {
      slug: 'loopgtm',
      installUrl: 'https://github.com/apps/loopgtm/installations/new',
      repoToken: async (owner: string, repo: string): Promise<string> => {
        throw new GitHubAppNotInstalledError(
          owner,
          repo,
          'https://github.com/apps/loopgtm/installations/new',
        )
      },
      reachableRepos: async () => ({ repos: [], truncated: false }),
    }
    const api = fakeApi({ counts: async () => ({ stars: 45, forks: 3 }) })
    await readGitHubMetrics(db, { api, now, app })
    const [summary] = await repoSummaries(db, project, now)
    expect(summary!.stars).toBe(45)
    expect(summary!.trafficError).toMatch(/^LoopGTM's GitHub App cannot read acme\/tool/)
  })
})
