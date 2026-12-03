import { PublishError } from '../queue/publish'

export type GitHubRepo = {
  owner: string
  name: string
  /** The branch the pull request goes into. */
  base: string
  token: string
  fetch?: typeof fetch
}

type Version = { title: string; description: string; body: string; coverAlt: string }

export type PublishableArticle = {
  slug: string
  /** YYYY-MM-DD, the date the site shows. */
  date: string
  versions: Partial<Record<'en' | 'pt-br', Version>>
  sources: { title: string; url: string }[]
}

type RepoFile = { path: string; content: string | Uint8Array }

/** A YAML double-quoted scalar; JSON string escaping is valid YAML. */
const q = (value: string) => JSON.stringify(value)

/**
 * The files of one article as the site reads them: `content/blog/<lang>/<slug>.md` with its
 * frontmatter, and the cover at `public/blog/<slug>.webp`.
 */
export function articleFiles(article: PublishableArticle, cover: Uint8Array): RepoFile[] {
  const coverPath = `/blog/${article.slug}.webp`
  const files: RepoFile[] = []
  for (const lang of ['en', 'pt-br'] as const) {
    const v = article.versions[lang]
    if (!v) continue
    const frontmatter = [
      '---',
      `title: ${q(v.title)}`,
      `description: ${q(v.description)}`,
      `date: ${q(article.date)}`,
      `cover: ${q(coverPath)}`,
      `coverAlt: ${q(v.coverAlt)}`,
      'sources:',
      ...article.sources.flatMap((s) => [`  - title: ${q(s.title)}`, `    url: ${q(s.url)}`]),
      '---',
      '',
      '',
    ]
    files.push({
      path: `content/blog/${lang}/${article.slug}.md`,
      content: `${frontmatter.join('\n')}${v.body.trim()}\n`,
    })
  }
  files.push({ path: `public${coverPath}`, content: cover })
  return files
}

/** Statuses that a second attempt cannot fix: a bad or revoked token, a missing repository. */
const FINAL = new Set([400, 401, 403, 404, 422])

function client(repo: GitHubRepo) {
  const doFetch = repo.fetch ?? fetch
  const root = `https://api.github.com/repos/${repo.owner}/${repo.name}`
  return async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { created?: false | 'unknown'; allow?: number[] } = {},
  ): Promise<{ status: number; data: T }> {
    let res: Response
    try {
      res = await doFetch(`${root}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${repo.token}`,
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

/**
 * Commits the article on the branch `blog/<slug>` and opens a pull request into the base branch.
 * Running it again for the same article returns the pull request already open, so a lost job never
 * opens a second one.
 */
export async function openArticlePullRequest(
  repo: GitHubRepo,
  article: PublishableArticle,
  cover: Uint8Array,
): Promise<string> {
  const call = client(repo)
  const branch = `blog/${article.slug}`
  const base = await call<{ object: { sha: string } }>('GET', `/git/ref/heads/${repo.base}`)
  const parent = base.data.object.sha
  const commit = await call<{ tree: { sha: string } }>('GET', `/git/commits/${parent}`)
  const tree = []
  for (const file of articleFiles(article, cover)) {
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
  const title = article.versions.en?.title ?? article.versions['pt-br']!.title
  const newCommit = await call<{ sha: string }>('POST', '/git/commits', {
    message: `Add the article "${title}"`,
    tree: newTree.data.sha,
    parents: [parent],
  })
  const ref = await call(
    'POST',
    '/git/refs',
    { ref: `refs/heads/${branch}`, sha: newCommit.data.sha },
    { allow: [422] },
  )
  if (ref.status === 422) {
    const open = await call<{ html_url: string }[]>(
      'GET',
      `/pulls?state=open&head=${encodeURIComponent(`${repo.owner}:${branch}`)}`,
    )
    if (open.data[0]) return open.data[0].html_url
    await call('PATCH', `/git/refs/heads/${branch}`, { sha: newCommit.data.sha, force: true })
  }
  const pull = await call<{ html_url: string }>(
    'POST',
    '/pulls',
    {
      title: `Blog: ${title}`,
      head: branch,
      base: repo.base,
      body: [
        `Adds the article "${title}" in ${Object.keys(article.versions).join(' and ')}, with its cover.`,
        '',
        'Written by LoopGTM and approved in its queue. Merging publishes nothing until the site is deployed.',
        '',
        'Sources:',
        ...article.sources.map((s) => `- [${s.title}](${s.url})`),
      ].join('\n'),
    },
    { created: 'unknown' },
  )
  return pull.data.html_url
}
