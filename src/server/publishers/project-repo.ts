import { eq } from 'drizzle-orm'
import { z } from 'zod'

import type { Database } from '../db'
import { projects } from '../db/schema'
import { GitHubAppError, githubAppFromEnv, installUrl, type GitHubApp } from '../github/app'
import { PublishError } from '../queue/publish'
import { client, type GitHubRepo } from './github'

export const DEFAULT_SITE_BASE = 'workspace'

/** GitHub's rules for an account or repository name, kept loose: letters, digits, `.`, `-`, `_`. */
const NAME = /^[A-Za-z0-9_.-]{1,100}$/

export const siteRepoSchema = z.object({
  owner: z.string().trim().regex(NAME, 'not a GitHub account name'),
  name: z.string().trim().regex(NAME, 'not a GitHub repository name'),
  base: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[^\s~^:?*[\\]+$/, 'not a branch name')
    .default(DEFAULT_SITE_BASE),
})

export type SiteRepoRef = z.output<typeof siteRepoSchema>

/** Why a repository cannot be connected, with the HTTP status the route answers. */
export class SiteRepoError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 422 | 502,
  ) {
    super(message)
    this.name = 'SiteRepoError'
  }
}

/** The App named by the environment; `app` given (an App or null) wins, so a test brings its own. */
function appOf(env: NodeJS.ProcessEnv, app: GitHubApp | null | undefined) {
  return app !== undefined ? app : githubAppFromEnv(env)
}

async function projectRow(db: Database, projectId: string) {
  const [row] = await db
    .select({
      name: projects.name,
      owner: projects.siteRepoOwner,
      repo: projects.siteRepoName,
      base: projects.siteRepoBase,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
  return row
}

/** The repository a project connected, or null. Undefined when the project does not exist. */
export async function connectedSiteRepo(
  db: Database,
  projectId: string,
): Promise<SiteRepoRef | null | undefined> {
  const row = await projectRow(db, projectId)
  if (!row) return undefined
  if (!row.owner || !row.repo) return null
  return { owner: row.owner, name: row.repo, base: row.base ?? DEFAULT_SITE_BASE }
}

/**
 * The repository a project's articles and code fixes go to, carrying a token for it, or the reason
 * there is none. The token is the LoopGTM GitHub App's, minted for that one repository and asked
 * again at each request, so a job longer than the token's hour never holds an expired one. Only
 * without an App (`GITHUB_APP_ID` unset) does `GITHUB_TOKEN` stand in, for local development.
 *
 * Throws only what trying again may fix (GitHub down, a rate limit); every lasting problem is a
 * `missing` that names the project and what to do.
 */
export async function projectSiteRepo(
  db: Database,
  projectId: string,
  env: NodeJS.ProcessEnv = process.env,
  app?: GitHubApp | null,
): Promise<GitHubRepo | { missing: string }> {
  const row = await projectRow(db, projectId)
  if (!row) return { missing: `Project ${projectId} does not exist` }
  if (!row.owner || !row.repo) {
    return {
      missing: `Project "${row.name}" has no GitHub repository connected. Connect one in Setup, under Repository, so its articles and code fixes have somewhere to go.`,
    }
  }
  const owner = row.owner
  const name = row.repo
  const base = row.base ?? DEFAULT_SITE_BASE
  try {
    const github = appOf(env, app)
    if (github) {
      // Asked now, so a missing installation shows up before any work, not halfway through it.
      await github.repoToken(owner, name)
      return { owner, name, base, token: () => github.repoToken(owner, name) }
    }
  } catch (error) {
    if (error instanceof GitHubAppError && !error.retryable) {
      return { missing: `Project "${row.name}": ${error.message}` }
    }
    throw error
  }
  if (env.GITHUB_TOKEN) return { owner, name, base, token: env.GITHUB_TOKEN }
  return {
    missing: `Project "${row.name}" is connected to ${owner}/${name}, but LoopGTM has no GitHub App: set GITHUB_APP_ID, GITHUB_APP_SLUG and GITHUB_APP_PRIVATE_KEY_FILE (docs/ENVIRONMENT.md).`,
  }
}

/**
 * Connects a repository to a project, or disconnects it with `null`. A repository is stored only
 * when the App is installed on it and its base branch exists, so a publish never finds out later.
 */
export async function connectSiteRepo(
  db: Database,
  projectId: string,
  input: SiteRepoRef | null,
  opts: { env?: NodeJS.ProcessEnv; app?: GitHubApp | null; fetch?: typeof fetch } = {},
): Promise<SiteRepoRef | null> {
  const row = await projectRow(db, projectId)
  if (!row) throw new SiteRepoError(`Project ${projectId} does not exist`, 404)
  if (input === null) {
    await db
      .update(projects)
      .set({ siteRepoOwner: null, siteRepoName: null, siteRepoBase: DEFAULT_SITE_BASE })
      .where(eq(projects.id, projectId))
    return null
  }
  const env = opts.env ?? process.env
  const { owner, name, base } = input
  let token: string
  try {
    const github = appOf(env, opts.app)
    if (github) token = await github.repoToken(owner, name)
    else if (env.GITHUB_TOKEN) token = env.GITHUB_TOKEN
    else {
      throw new SiteRepoError(
        'LoopGTM has no GitHub App: set GITHUB_APP_ID, GITHUB_APP_SLUG and GITHUB_APP_PRIVATE_KEY_FILE (docs/ENVIRONMENT.md)',
        422,
      )
    }
  } catch (error) {
    if (error instanceof GitHubAppError) {
      throw new SiteRepoError(error.message, error.retryable ? 502 : 422)
    }
    throw error
  }
  const call = client({ owner, name, base, token, fetch: opts.fetch })
  try {
    const branch = await call('GET', `/branches/${encodeURIComponent(base)}`, undefined, {
      allow: [404],
    })
    if (branch.status === 404) {
      throw new SiteRepoError(`${owner}/${name} has no branch "${base}"`, 422)
    }
  } catch (error) {
    if (error instanceof PublishError) throw new SiteRepoError(error.message, 502)
    throw error
  }
  await db
    .update(projects)
    .set({ siteRepoOwner: owner, siteRepoName: name, siteRepoBase: base })
    .where(eq(projects.id, projectId))
  return { owner, name, base }
}

/** The link that installs the App, or null when the environment names no App. */
export function appInstallUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const slug = env.GITHUB_APP_SLUG?.trim()
  return env.GITHUB_APP_ID?.trim() && slug ? installUrl(slug) : null
}

/** Most repositories the picker offers; past it, the owner types the name. */
export const REACHABLE_CAP = 200

/** The repositories the App can reach, for the picker in Setup. */
export async function reachableSiteRepos(
  env: NodeJS.ProcessEnv = process.env,
  app?: GitHubApp | null,
) {
  const github = appOf(env, app)
  if (!github) return { configured: false, installUrl: null, repos: [], truncated: false }
  const found = await github.reachableRepos(REACHABLE_CAP)
  return { configured: true, installUrl: github.installUrl, ...found }
}
