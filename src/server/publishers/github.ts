import { GitHubAppError } from '../github/app'
import { PublishError } from '../queue/publish'

export type GitHubRepo = {
  owner: string
  name: string
  /** The branch pull requests go into. */
  base: string
  /**
   * A personal token, or a function that answers a fresh one: the GitHub App's installation token
   * expires within the hour, so a long job asks for it at each request.
   */
  token: string | (() => Promise<string>)
  fetch?: typeof fetch
}

export type RepoFile = { path: string; content: string | Uint8Array }

/** Statuses that a second attempt cannot fix: a bad or revoked token, a missing repository. */
const FINAL = new Set([400, 401, 403, 404, 422])

export function client(repo: GitHubRepo) {
  const doFetch = repo.fetch ?? fetch
  const root = `https://api.github.com/repos/${repo.owner}/${repo.name}`
  return async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { created?: false | 'unknown'; allow?: number[] } = {},
  ): Promise<{ status: number; data: T }> {
    let token: string
    try {
      token = typeof repo.token === 'string' ? repo.token : await repo.token()
    } catch (error) {
      // Nothing was sent, so nothing was created; a lasting App problem is not tried again.
      throw new PublishError(
        `No GitHub token for ${repo.owner}/${repo.name}: ${error instanceof Error ? error.message : error}`,
        { created: false, retryable: !(error instanceof GitHubAppError) || error.retryable },
      )
    }
    let res: Response
    try {
      res = await doFetch(`${root}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch (error) {
      throw new PublishError(
        `GitHub did not answer ${method} ${path}: ${error instanceof Error ? error.message : error}`,
        { created: opts.created ?? false },
      )
    }
    const data = (await res.json().catch(() => ({}))) as T & { message?: string }
    if (!res.ok && !opts.allow?.includes(res.status)) {
      throw new PublishError(
        `GitHub answered ${res.status} to ${method} ${path}: ${data.message ?? ''}`,
        {
          created: false,
          retryable: !FINAL.has(res.status),
        },
      )
    }
    return { status: res.status, data }
  }
}

const toBase64 = (content: string | Uint8Array) =>
  Buffer.from(typeof content === 'string' ? Buffer.from(content, 'utf8') : content).toString(
    'base64',
  )

/** The paths of every file on the base branch, and the commit they were read at. */
export async function listFiles(repo: GitHubRepo) {
  const call = client(repo)
  const base = await call<{ object: { sha: string } }>('GET', `/git/ref/heads/${repo.base}`)
  const tree = await call<{ tree: { path: string; type: string }[]; truncated: boolean }>(
    'GET',
    `/git/trees/${base.data.object.sha}?recursive=1`,
  )
  return tree.data.tree.filter((e) => e.type === 'blob').map((e) => e.path)
}

/** One text file of the base branch, or null when it does not exist. */
export async function readFile(repo: GitHubRepo, path: string): Promise<string | null> {
  const call = client(repo)
  const res = await call<{ content?: string }>(
    'GET',
    `/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(repo.base)}`,
    undefined,
    { allow: [404] },
  )
  if (res.status === 404 || !res.data.content) return null
  return Buffer.from(res.data.content, 'base64').toString('utf8')
}

/**
 * One file of the base branch as the bytes stored, or null when it does not exist. For fonts and
 * other binary files, which `readFile` would mangle by decoding them as UTF-8. The contents API
 * serves files up to 1 MB this way.
 */
export async function readFileBytes(repo: GitHubRepo, path: string): Promise<Buffer | null> {
  const call = client(repo)
  const res = await call<{ content?: string; encoding?: string; size?: number }>(
    'GET',
    `/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(repo.base)}`,
    undefined,
    { allow: [404] },
  )
  if (res.status === 404 || res.data.content === undefined) return null
  // Over 1 MB the API answers an empty content with encoding "none"; empty bytes would be a lie.
  if (res.data.encoding !== undefined && res.data.encoding !== 'base64') {
    throw new Error(
      `${repo.owner}/${repo.name}:${path} is ${res.data.size ?? 'an unknown number of'} bytes, over what the GitHub contents API serves`,
    )
  }
  return Buffer.from(res.data.content, 'base64')
}

/**
 * Commits files on `branch`, made from the base branch, and opens a pull request into the base.
 * Running it again returns the pull request already open, so a lost job never opens a second one;
 * a branch left without a pull request is moved to the new commit.
 */
export async function openPullRequest(
  repo: GitHubRepo,
  change: { branch: string; files: RepoFile[]; commitMessage: string; title: string; body: string },
): Promise<string> {
  const call = client(repo)
  const base = await call<{ object: { sha: string } }>('GET', `/git/ref/heads/${repo.base}`)
  const parent = base.data.object.sha
  const commit = await call<{ tree: { sha: string } }>('GET', `/git/commits/${parent}`)
  const tree = []
  for (const file of change.files) {
    const blob = await call<{ sha: string }>('POST', '/git/blobs', {
      content: toBase64(file.content),
      encoding: 'base64',
    })
    tree.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.data.sha })
  }
  const newTree = await call<{ sha: string }>('POST', '/git/trees', {
    base_tree: commit.data.tree.sha,
    tree,
  })
  const newCommit = await call<{ sha: string }>('POST', '/git/commits', {
    message: change.commitMessage,
    tree: newTree.data.sha,
    parents: [parent],
  })
  const ref = await call(
    'POST',
    '/git/refs',
    { ref: `refs/heads/${change.branch}`, sha: newCommit.data.sha },
    { allow: [422] },
  )
  if (ref.status === 422) {
    const open = await call<{ html_url: string }[]>(
      'GET',
      `/pulls?state=open&head=${encodeURIComponent(`${repo.owner}:${change.branch}`)}`,
    )
    if (open.data[0]) return open.data[0].html_url
    await call('PATCH', `/git/refs/heads/${change.branch}`, {
      sha: newCommit.data.sha,
      force: true,
    })
  }
  const pull = await call<{ html_url: string }>(
    'POST',
    '/pulls',
    { title: change.title, head: change.branch, base: repo.base, body: change.body },
    { created: 'unknown' },
  )
  return pull.data.html_url
}
