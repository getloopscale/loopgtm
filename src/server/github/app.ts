import { createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'

/**
 * LoopGTM's GitHub App: the way the product reads and writes a project's repository. Each project
 * connects its own repository, and a token minted for that one repository replaces the owner's
 * personal token, whose hourly quota every local tool of his shared.
 *
 * Endpoints (docs.github.com, REST API 2022-11-28, read 2026-12-11): "Authenticating as a GitHub
 * App" for the JWT, `GET /repos/{owner}/{repo}/installation`,
 * `POST /app/installations/{id}/access_tokens`, `GET /app/installations` and
 * `GET /installation/repositories`. No installed loopzero-* package ships GitHub App auth
 * (checked 2026-12-11), and a JWT is a few lines of node:crypto, so there is no @octokit here.
 */

const API = 'https://api.github.com'
/** A token is used until five minutes before GitHub said it expires, so a long job never holds a dead one. */
const TOKEN_MARGIN_MS = 5 * 60_000
const PAGE = 100

/** Base of every failure talking to GitHub as the App. `retryable` is false when trying again cannot help. */
export class GitHubAppError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'GitHubAppError'
  }
}

/** The App is not installed on the repository, so it cannot act there until someone installs it. */
export class GitHubAppNotInstalledError extends GitHubAppError {
  constructor(
    readonly owner: string,
    readonly repo: string,
    readonly installUrl: string,
  ) {
    super(
      `The LoopGTM GitHub App is not installed on ${owner}/${repo}. Install it on that repository at ${installUrl}`,
      false,
      404,
    )
    this.name = 'GitHubAppNotInstalledError'
  }
}

/** The file `GITHUB_APP_PRIVATE_KEY_FILE` names cannot be read. */
export class PrivateKeyUnreadableError extends GitHubAppError {
  constructor(path: string, purpose: string, cause: unknown) {
    super(
      `Cannot read the GitHub App private key at ${path} ${purpose}: ${cause instanceof Error ? cause.message : String(cause)}`,
      false,
    )
    this.name = 'PrivateKeyUnreadableError'
  }
}

/** The private key file holds something other than an RSA private key in PEM. */
export class PrivateKeyInvalidError extends GitHubAppError {
  constructor(path: string, purpose: string) {
    super(
      `The GitHub App private key at ${path} is not a valid RSA private key in PEM ${purpose}. Download a new one from the App's settings page.`,
      false,
    )
    this.name = 'PrivateKeyInvalidError'
  }
}

/** The environment names an App only in part. */
export class GitHubAppConfigError extends GitHubAppError {
  constructor(message: string) {
    super(message, false)
    this.name = 'GitHubAppConfigError'
  }
}

export const installUrl = (slug: string) => `https://github.com/apps/${slug}/installations/new`

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')

/**
 * The JWT that authenticates as the App: issued a minute back against clock drift and valid for
 * nine minutes, under GitHub's ten minute limit.
 */
export function appJwt(appId: string, key: KeyObject, now = Date.now()): string {
  const seconds = Math.floor(now / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64url(
    JSON.stringify({
      iat: seconds - 60,
      exp: seconds + 540,
      iss: /^\d+$/.test(appId) ? Number(appId) : appId,
    }),
  )
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), key)
  return `${header}.${payload}.${base64url(signature)}`
}

export type ReachableRepo = { owner: string; name: string; defaultBranch: string; private: boolean }

export type GitHubApp = {
  readonly slug: string
  readonly installUrl: string
  /** A token for `owner/repo` only, from the cache while it has more than five minutes left. */
  repoToken(owner: string, repo: string): Promise<string>
  /** Every repository of every installation, up to `cap`; `truncated` when there were more. */
  reachableRepos(cap: number): Promise<{ repos: ReachableRepo[]; truncated: boolean }>
}

type AppOptions = {
  appId: string
  slug: string
  privateKeyFile: string
  fetch?: typeof fetch
  now?: () => number
}

export function createGitHubApp(opts: AppOptions): GitHubApp {
  // Read at each call, so a fetch swapped in after the App was built is the one used.
  const doFetch: typeof fetch = (input, init) => (opts.fetch ?? globalThis.fetch)(input, init)
  const now = opts.now ?? Date.now
  const tokens = new Map<string, { token: string; usableUntil: number }>()
  const link = installUrl(opts.slug)

  function privateKey(purpose: string): KeyObject {
    let pem: string
    try {
      pem = readFileSync(opts.privateKeyFile, 'utf8')
    } catch (error) {
      throw new PrivateKeyUnreadableError(opts.privateKeyFile, purpose, error)
    }
    try {
      const key = createPrivateKey(pem)
      if (key.asymmetricKeyType !== 'rsa') throw new Error('not RSA')
      return key
    } catch {
      throw new PrivateKeyInvalidError(opts.privateKeyFile, purpose)
    }
  }

  async function call<T>(
    method: string,
    path: string,
    auth: string,
    what: string,
    body?: unknown,
  ): Promise<{ status: number; data: T }> {
    let res: Response
    try {
      res = await doFetch(`${API}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${auth}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch (error) {
      throw new GitHubAppError(
        `GitHub did not answer ${method} ${path} ${what}: ${error instanceof Error ? error.message : String(error)}`,
        true,
      )
    }
    const data = (await res.json().catch(() => ({}))) as T & { message?: string }
    if (!res.ok && res.status !== 404) {
      // A rate limit answers 403 or 429 and passes; any other 4xx will answer the same way again.
      const limited =
        res.status === 429 ||
        (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')
      throw new GitHubAppError(
        `GitHub answered ${res.status} to ${method} ${path} ${what}: ${data.message ?? ''}`,
        limited || res.status >= 500,
        res.status,
      )
    }
    return { status: res.status, data }
  }

  const jwtFor = (purpose: string) => appJwt(opts.appId, privateKey(purpose), now())

  async function mint(installationId: number, what: string, jwt: string, repo?: string) {
    const res = await call<{ token: string; expires_at: string }>(
      'POST',
      `/app/installations/${installationId}/access_tokens`,
      jwt,
      what,
      repo ? { repositories: [repo] } : undefined,
    )
    if (res.status === 404) {
      throw new GitHubAppError(`Installation ${installationId} is gone ${what}`, false, 404)
    }
    return res.data
  }

  return {
    slug: opts.slug,
    installUrl: link,

    async repoToken(owner, repo) {
      const key = `${owner}/${repo}`.toLowerCase()
      const cached = tokens.get(key)
      if (cached && now() < cached.usableUntil) return cached.token
      const what = `for ${owner}/${repo}`
      const jwt = jwtFor(`to reach ${owner}/${repo}`)
      const installation = await call<{ id: number }>(
        'GET',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/installation`,
        jwt,
        what,
      )
      if (installation.status === 404) throw new GitHubAppNotInstalledError(owner, repo, link)
      const minted = await mint(installation.data.id, what, jwt, repo)
      tokens.set(key, {
        token: minted.token,
        usableUntil: Date.parse(minted.expires_at) - TOKEN_MARGIN_MS,
      })
      return minted.token
    },

    async reachableRepos(cap) {
      const what = 'to list the repositories the App reaches'
      const jwt = jwtFor(what)
      const repos: ReachableRepo[] = []
      for (let page = 1; ; page++) {
        const installations = await call<{ id: number }[]>(
          'GET',
          `/app/installations?per_page=${PAGE}&page=${page}`,
          jwt,
          what,
        )
        const list = Array.isArray(installations.data) ? installations.data : []
        for (const installation of list) {
          const { token } = await mint(installation.id, what, jwt)
          for (let repoPage = 1; ; repoPage++) {
            const res = await call<{
              repositories?: {
                name: string
                owner: { login: string }
                default_branch: string
                private: boolean
              }[]
            }>('GET', `/installation/repositories?per_page=${PAGE}&page=${repoPage}`, token, what)
            const found = res.data.repositories ?? []
            for (const r of found) {
              if (repos.length === cap) return { repos, truncated: true }
              repos.push({
                owner: r.owner.login,
                name: r.name,
                defaultBranch: r.default_branch,
                private: r.private,
              })
            }
            if (found.length < PAGE) break
          }
        }
        if (list.length < PAGE) return { repos, truncated: false }
      }
    },
  }
}

const apps = new Map<string, GitHubApp>()

/**
 * The App the environment names, or null when `GITHUB_APP_ID` is not set. One instance per
 * configuration, so its token cache lives as long as the process.
 */
export function githubAppFromEnv(env: NodeJS.ProcessEnv = process.env): GitHubApp | null {
  const appId = env.GITHUB_APP_ID?.trim()
  if (!appId) return null
  const slug = env.GITHUB_APP_SLUG?.trim()
  const privateKeyFile = env.GITHUB_APP_PRIVATE_KEY_FILE?.trim()
  if (!slug || !privateKeyFile) {
    throw new GitHubAppConfigError(
      'GITHUB_APP_ID is set, so GITHUB_APP_SLUG and GITHUB_APP_PRIVATE_KEY_FILE must be set too (docs/ENVIRONMENT.md)',
    )
  }
  const key = `${appId}|${slug}|${privateKeyFile}`
  let app = apps.get(key)
  if (!app) {
    app = createGitHubApp({ appId, slug, privateKeyFile })
    apps.set(key, app)
  }
  return app
}
