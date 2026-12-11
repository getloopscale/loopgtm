import { describe, expect, it } from 'vitest'

import { PublishError } from '../queue/publish'
import { articleFiles, openArticlePullRequest, type GitHubRepo } from './github-blog'

const article = {
  slug: 'deploy-an-agent',
  date: '2026-12-03',
  versions: {
    en: {
      title: 'Deploy an agent',
      description: 'How to "deploy".',
      body: 'Body [[1]](https://a.example/).',
      coverAlt: 'A key',
    },
    'pt-br': {
      title: 'Implantar um agente',
      description: 'Como implantar.',
      body: 'Corpo [[1]](https://a.example/).',
      coverAlt: 'Uma chave',
    },
  },
  sources: [{ title: 'A: source', url: 'https://a.example/' }],
}

describe('articleFiles', () => {
  it('writes one Markdown file per language with the frontmatter the site validates, and the cover', () => {
    const files = articleFiles(article, new Uint8Array([1, 2]))
    expect(files.map((f) => f.path)).toEqual([
      'content/blog/en/deploy-an-agent.md',
      'content/blog/pt-br/deploy-an-agent.md',
      'public/blog/deploy-an-agent.webp',
    ])
    expect(files[0]!.content).toBe(
      [
        '---',
        'title: "Deploy an agent"',
        'description: "How to \\"deploy\\"."',
        'date: "2026-12-03"',
        'cover: "/blog/deploy-an-agent.webp"',
        'coverAlt: "A key"',
        'sources:',
        '  - title: "A: source"',
        '    url: "https://a.example/"',
        '---',
        '',
        'Body [[1]](https://a.example/).',
        '',
      ].join('\n'),
    )
    expect(files[2]!.content).toEqual(new Uint8Array([1, 2]))
  })

  it('lists the topics after coverAlt in both languages when the article has topics', () => {
    const files = articleFiles({ ...article, topics: ['loopzero', 'guides'] }, new Uint8Array([1]))
    expect(String(files[0]!.content)).toContain(
      'coverAlt: "A key"\ntopics: ["loopzero", "guides"]\nsources:',
    )
    expect(String(files[1]!.content)).toContain(
      'coverAlt: "Uma chave"\ntopics: ["loopzero", "guides"]\nsources:',
    )
  })

  it('writes no topics line when the article has none, since older sites refuse the field', () => {
    const files = articleFiles({ ...article, topics: [] }, new Uint8Array([1]))
    expect(String(files[0]!.content)).not.toContain('topics:')
    expect(String(files[1]!.content)).not.toContain('topics:')
  })

  it('adds each figure the bodies show, numbered after the slug, beside the cover', () => {
    const withFigure = {
      ...article,
      versions: {
        en: { ...article.versions.en, body: 'Body.\n\n![A tree](/blog/deploy-an-agent-1.webp)' },
        'pt-br': {
          ...article.versions['pt-br'],
          body: 'Corpo.\n\n![Uma árvore](/blog/deploy-an-agent-1.webp)',
        },
      },
    }
    const files = articleFiles(withFigure, new Uint8Array([1]), [new Uint8Array([7])])
    expect(files.map((f) => f.path)).toEqual([
      'content/blog/en/deploy-an-agent.md',
      'content/blog/pt-br/deploy-an-agent.md',
      'public/blog/deploy-an-agent.webp',
      'public/blog/deploy-an-agent-1.webp',
    ])
    expect(files[3]!.content).toEqual(new Uint8Array([7]))
  })

  it('refuses a figure that one language does not show, so no language ships without it', () => {
    const missing = {
      ...article,
      versions: {
        en: { ...article.versions.en, body: '![A tree](/blog/deploy-an-agent-1.webp)' },
        'pt-br': article.versions['pt-br'],
      },
    }
    expect(() => articleFiles(missing, new Uint8Array([1]), [new Uint8Array([7])])).toThrow(
      'The pt-br version does not show /blog/deploy-an-agent-1.webp',
    )
  })
})

/** A fake of the parts of the GitHub REST API the publisher calls. */
function fakeGitHub(opts: { branchExists?: boolean; openPr?: string; failPulls?: number } = {}) {
  const calls: string[] = []
  const fetch: typeof globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace('/repos/o/r', '')
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${path}`)
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    if (method === 'GET' && path === '/git/ref/heads/develop')
      return json(200, { object: { sha: 'base' } })
    if (method === 'GET' && path === '/git/commits/base')
      return json(200, { tree: { sha: 'tree0' } })
    if (method === 'POST' && path === '/git/blobs') return json(201, { sha: `blob${calls.length}` })
    if (method === 'POST' && path === '/git/trees') return json(201, { sha: 'tree1' })
    if (method === 'POST' && path === '/git/commits') return json(201, { sha: 'commit1' })
    if (method === 'POST' && path === '/git/refs')
      return opts.branchExists ? json(422, { message: 'Reference already exists' }) : json(201, {})
    if (method === 'PATCH' && path === '/git/refs/heads/blog/deploy-an-agent') return json(200, {})
    if (method === 'GET' && path === '/pulls')
      return json(200, opts.openPr ? [{ html_url: opts.openPr }] : [])
    if (method === 'POST' && path === '/pulls')
      return opts.failPulls
        ? json(opts.failPulls, { message: 'nope' })
        : json(201, { html_url: 'https://github.com/o/r/pull/7' })
    return json(404, { message: `unexpected ${method} ${path}` })
  }) as typeof fetch
  return { calls, fetch }
}

const repo = (fetch: typeof globalThis.fetch): GitHubRepo => ({
  owner: 'o',
  name: 'r',
  base: 'develop',
  token: 't',
  fetch,
})

describe('openArticlePullRequest', () => {
  it('commits the files on a branch of their own and opens a pull request to the base branch', async () => {
    const gh = fakeGitHub()
    const url = await openArticlePullRequest(repo(gh.fetch), article, new Uint8Array([1]))
    expect(url).toBe('https://github.com/o/r/pull/7')
    expect(gh.calls.filter((c) => !c.endsWith('/git/blobs'))).toEqual([
      'GET /git/ref/heads/develop',
      'GET /git/commits/base',
      'POST /git/trees',
      'POST /git/commits',
      'POST /git/refs',
      'POST /pulls',
    ])
  })

  it('returns the open pull request of an earlier attempt instead of opening a second one', async () => {
    const gh = fakeGitHub({ branchExists: true, openPr: 'https://github.com/o/r/pull/3' })
    expect(await openArticlePullRequest(repo(gh.fetch), article, new Uint8Array([1]))).toBe(
      'https://github.com/o/r/pull/3',
    )
    expect(gh.calls).not.toContain('POST /pulls')
  })

  it('moves a branch left without a pull request to the new commit, then opens one', async () => {
    const gh = fakeGitHub({ branchExists: true })
    await openArticlePullRequest(repo(gh.fetch), article, new Uint8Array([1]))
    expect(gh.calls).toContain('PATCH /git/refs/heads/blog/deploy-an-agent')
    expect(gh.calls.at(-1)).toBe('POST /pulls')
  })

  it('says nothing was created when GitHub refuses, and not to retry a refused token', async () => {
    const gh = fakeGitHub({ failPulls: 401 })
    const error = await openArticlePullRequest(repo(gh.fetch), article, new Uint8Array([1])).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(PublishError)
    expect(error).toMatchObject({ created: false, retryable: false })
  })
})
