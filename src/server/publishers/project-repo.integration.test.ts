import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { createGitHubApp, type GitHubApp } from '../github/app'
import { client } from './github'
import { connectSiteRepo, projectSiteRepo, SiteRepoError } from './project-repo'

// The callers open their own database through `getDb()`; the test points it at its own pool.
const testDb = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('../db', () => ({ getDb: () => testDb.current }))

// The writer stops right after it read the site's topics: what it read is what this test checks.
const written = vi.hoisted(() => ({ topics: undefined as unknown }))
vi.mock('../writer/write-article', () => ({
  writeArticle: (input: { topics: unknown }) => {
    written.topics = input.topics
    throw new Error('stopped by the test')
  },
}))

const url = process.env.DATABASE_URL

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const keyPath = join(mkdtempSync(join(tmpdir(), 'project-repo-')), 'app.pem')
writeFileSync(keyPath, privateKey.export({ type: 'pkcs1', format: 'pem' }).toString())

type Seen = { method: string; url: string; auth: string | null }

/**
 * A GitHub where the App is installed on the repositories in `installed` (installation 7), each
 * with the branches `workspace` and `main`, and every other request answers 500.
 */
function fakeGitHub(installed: string[]) {
  const seen: Seen[] = []
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const href = String(input)
    const method = init?.method ?? 'GET'
    seen.push({ method, url: href, auth: new Headers(init?.headers).get('authorization') })
    const repo = /^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)\/(.+)$/.exec(href)
    if (repo && repo[3] === 'installation') {
      return installed.includes(`${repo[1]}/${repo[2]}`)
        ? Response.json({ id: 7 })
        : Response.json({ message: 'Not Found' }, { status: 404 })
    }
    if (href === 'https://api.github.com/app/installations/7/access_tokens') {
      const body = JSON.parse(String(init?.body)) as { repositories: string[] }
      return Response.json(
        { token: `app-token-${body.repositories[0]}`, expires_at: '2099-01-01T00:00:00Z' },
        { status: 201 },
      )
    }
    if (repo && /^branches\/(workspace|main)$/.test(repo[3]!)) return Response.json({ name: 'x' })
    if (repo && repo[3]!.startsWith('branches/'))
      return Response.json({ message: 'Branch not found' }, { status: 404 })
    if (repo && repo[3]!.startsWith('contents/content/blog/topics.json')) {
      const topics = { topics: [{ slug: repo[2], en: repo[2], 'pt-br': repo[2] }] }
      return Response.json({ content: Buffer.from(JSON.stringify(topics)).toString('base64') })
    }
    if (repo && repo[3]!.startsWith('contents/'))
      return Response.json({ message: 'Not Found' }, { status: 404 })
    return Response.json({ message: 'not in the fake' }, { status: 500 })
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, seen }
}

const appWith = (github: ReturnType<typeof fakeGitHub>): GitHubApp =>
  createGitHubApp({
    appId: '99',
    slug: 'loopgtm-test',
    privateKeyFile: keyPath,
    fetch: github.fetch,
  })

const NO_APP: NodeJS.ProcessEnv = {}

describe.skipIf(!url)("each project's own repository", () => {
  let pool: pg.Pool
  let db: Database
  let a: string
  let b: string
  let none: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    testDb.current = db
    await migrate(db, { migrationsFolder: 'drizzle' })
    const stamp = Date.now()
    const rows = await db
      .insert(schema.projects)
      .values([
        {
          name: 'Repo A',
          siteUrl: `https://repo-a-${stamp}.example/`,
          autopilot: true,
          siteRepoOwner: 'acme',
          siteRepoName: 'site-a',
          siteRepoBase: 'workspace',
        },
        {
          name: 'Repo B',
          siteUrl: `https://repo-b-${stamp}.example/`,
          siteRepoOwner: 'beta',
          siteRepoName: 'site-b',
          siteRepoBase: 'main',
        },
        { name: 'Repo None', siteUrl: `https://repo-none-${stamp}.example/` },
      ])
      .returning()
    a = rows[0]!.id
    b = rows[1]!.id
    none = rows[2]!.id
  })

  afterAll(async () => {
    const ids = [a, b, none].filter(Boolean)
    if (ids.length) await db.delete(schema.projects).where(inArray(schema.projects.id, ids))
    await pool?.end()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  describe('projectSiteRepo', () => {
    it('resolves a connected project to its repository with a token the App minted for it', async () => {
      const github = fakeGitHub(['acme/site-a'])

      const repo = await projectSiteRepo(db, a, { GITHUB_TOKEN: 'personal' }, appWith(github))

      expect(repo).toMatchObject({ owner: 'acme', name: 'site-a', base: 'workspace' })
      if ('missing' in repo) throw new Error(repo.missing)
      const call = client({ ...repo, fetch: github.fetch })
      await call('GET', '/branches/workspace')
      expect(github.seen.at(-1)?.auth).toBe('Bearer app-token-site-a')
    })

    it('says a project with no repository has nowhere to publish, naming it', async () => {
      const repo = await projectSiteRepo(db, none, NO_APP, appWith(fakeGitHub([])))

      expect(repo).toEqual({ missing: expect.stringContaining('"Repo None"') })
      expect('missing' in repo && repo.missing).toMatch(/Connect one in Setup/)
    })

    it('says the App must be installed, with its link, when it is not on the repository', async () => {
      const repo = await projectSiteRepo(db, b, NO_APP, appWith(fakeGitHub([])))

      expect('missing' in repo && repo.missing).toContain('"Repo B"')
      expect('missing' in repo && repo.missing).toContain(
        'https://github.com/apps/loopgtm-test/installations/new',
      )
    })

    it('uses GITHUB_TOKEN with the project repository in development, when no App is set', async () => {
      const repo = await projectSiteRepo(db, b, { GITHUB_TOKEN: 'dev-token' }, null)

      expect(repo).toEqual({ owner: 'beta', name: 'site-b', base: 'main', token: 'dev-token' })
    })

    it('never falls back to a site set by the environment', async () => {
      const env = { GITHUB_TOKEN: 'dev-token', SITE_GITHUB_REPO: 'getloopscale/website' }

      const repo = await projectSiteRepo(db, none, env, null)

      expect(repo).toEqual({ missing: expect.stringContaining('"Repo None"') })
    })
  })

  describe('connecting a repository', () => {
    let c: string
    beforeEach(async () => {
      const [row] = await db
        .insert(schema.projects)
        .values({ name: 'Repo C', siteUrl: `https://repo-c-${Date.now()}.example/` })
        .returning()
      c = row!.id
    })
    afterEach(async () => {
      await db.delete(schema.projects).where(eq(schema.projects.id, c))
    })

    const columns = async () => {
      const [row] = await db
        .select({
          owner: schema.projects.siteRepoOwner,
          name: schema.projects.siteRepoName,
          base: schema.projects.siteRepoBase,
        })
        .from(schema.projects)
        .where(eq(schema.projects.id, c))
      return row
    }

    it('refuses a repository the App is not installed on, with the install link', async () => {
      const github = fakeGitHub([])

      const error = await connectSiteRepo(
        db,
        c,
        { owner: 'gamma', name: 'site', base: 'workspace' },
        { env: NO_APP, app: appWith(github), fetch: github.fetch },
      ).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(SiteRepoError)
      expect((error as SiteRepoError).status).toBe(422)
      expect((error as Error).message).toContain(
        'https://github.com/apps/loopgtm-test/installations/new',
      )
      expect(await columns()).toEqual({ owner: null, name: null, base: 'workspace' })
    })

    it('refuses a base branch the repository does not have', async () => {
      const github = fakeGitHub(['gamma/site'])

      const error = await connectSiteRepo(
        db,
        c,
        { owner: 'gamma', name: 'site', base: 'nope' },
        { env: NO_APP, app: appWith(github), fetch: github.fetch },
      ).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(SiteRepoError)
      expect((error as Error).message).toMatch(/gamma\/site has no branch "nope"/)
      expect(await columns()).toEqual({ owner: null, name: null, base: 'workspace' })
    })

    it('stores a repository the App reaches, then clears it', async () => {
      const github = fakeGitHub(['gamma/site'])
      const opts = { env: NO_APP, app: appWith(github), fetch: github.fetch }

      await connectSiteRepo(db, c, { owner: 'gamma', name: 'site', base: 'main' }, opts)
      const connected = await columns()
      await connectSiteRepo(db, c, null, opts)

      expect(connected).toEqual({ owner: 'gamma', name: 'site', base: 'main' })
      expect(await columns()).toEqual({ owner: null, name: null, base: 'workspace' })
    })
  })

  describe('the callers', () => {
    /** The environment the callers read: an App whose key is the test key, fetch at the boundary. */
    function appEnvironment(installed: string[]) {
      const github = fakeGitHub(installed)
      vi.stubGlobal('fetch', github.fetch)
      vi.stubEnv('GITHUB_APP_ID', '99')
      vi.stubEnv('GITHUB_APP_SLUG', `loopgtm-callers-${Math.random()}`)
      vi.stubEnv('GITHUB_APP_PRIVATE_KEY_FILE', keyPath)
      vi.stubEnv('GITHUB_TOKEN', '')
      return github
    }
    const touched = (github: ReturnType<typeof fakeGitHub>) =>
      [...new Set(github.seen.map((s) => /\/repos\/([^/]+\/[^/]+)\//.exec(s.url)?.[1]))].filter(
        Boolean,
      )

    it("a code fix reads the fix's project repository", async () => {
      const github = appEnvironment(['acme/site-a', 'beta/site-b'])
      const { runCodeFixJob } = await import('../codefix/store')
      const [run] = await db.insert(schema.auditRuns).values({ projectId: b }).returning()
      const [finding] = await db
        .insert(schema.auditFindings)
        .values({
          runId: run!.id,
          pageUrl: 'https://repo-b.example/',
          kind: 'long_title',
          detail: 'The title has 80 characters.',
          fix: 'Shorten the title.',
        })
        .returning()
      const [fix] = await db
        .insert(schema.codeFixes)
        .values({ projectId: b, source: 'audit', sourceId: finding!.id })
        .returning()

      await runCodeFixJob(fix!.id, taskContext()).catch(() => undefined)

      expect(touched(github)).toEqual(['beta/site-b'])
    })

    it("a published blog card opens its pull request on the article's project repository", async () => {
      const github = appEnvironment(['acme/site-a', 'beta/site-b'])
      const { blogPublisher } = await import('./blog')
      const [article] = await db
        .insert(schema.articles)
        .values({ projectId: a, topic: 'Which repo?' })
        .returning()

      const error = await blogPublisher({
        id: 'card',
        title: null,
        body: '',
        media: [],
        attempt: 1,
        payload: { articleId: article!.id },
      }).catch((e: unknown) => e)

      // The article is not written, so nothing is pushed; the repository was resolved first.
      expect((error as Error).message).toMatch(/is not ready/)
      expect(touched(github)).toEqual(['acme/site-a'])
    })

    it('a blog card of a project with no repository says so, naming the project', async () => {
      appEnvironment(['acme/site-a'])
      const { blogPublisher } = await import('./blog')
      const [article] = await db
        .insert(schema.articles)
        .values({ projectId: none, topic: 'Where to?' })
        .returning()

      const error = await blogPublisher({
        id: 'card',
        title: null,
        body: '',
        media: [],
        attempt: 1,
        payload: { articleId: article!.id },
      }).catch((e: unknown) => e)

      expect((error as Error).message).toContain('"Repo None"')
    })

    it("an article on autopilot ships on its project's repository", async () => {
      const github = appEnvironment(['acme/site-a', 'beta/site-b'])
      const { shipPublishedArticle } = await import('../jobs/ship-article')
      const [draft] = await db
        .insert(schema.drafts)
        .values({
          projectId: a,
          agent: 'writer',
          channel: 'blog',
          body: 'text',
          externalUrl: 'https://github.com/acme/site-a/pull/12',
        })
        .returning()

      await shipPublishedArticle(db, draft!.id).catch(() => undefined)

      expect(touched(github)).toEqual(['acme/site-a'])
    })

    it("the writer reads the topics of the article's project repository", async () => {
      appEnvironment(['acme/site-a', 'beta/site-b'])
      vi.stubEnv('LOOPZERO_SEARCH', 'searxng:http://127.0.0.1:9')
      const { runWriteArticle } = await import('../writer/run')
      const [article] = await db
        .insert(schema.articles)
        .values({ projectId: b, topic: 'Topics of B' })
        .returning()

      await runWriteArticle(article!.id, taskContext()).catch(() => undefined)

      expect(written.topics).toEqual([expect.objectContaining({ slug: 'site-b' })])
    })

    function taskContext(): TaskContext {
      return { db, signal: new AbortController().signal, extendLease: async () => {} }
    }
  })
})
