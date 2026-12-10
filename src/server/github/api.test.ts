import { describe, expect, it } from 'vitest'

import { GitHubReadError, githubApi, repoName } from './api'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('the name of a repository', () => {
  it('accepts owner/name and the address of the repository, in lower case', () => {
    expect(repoName('getloopscale/LoopGTM')).toBe('getloopscale/loopgtm')
    expect(repoName('https://github.com/getloopscale/loopzero')).toBe('getloopscale/loopzero')
    expect(repoName('https://github.com/getloopscale/loopzero.git/')).toBe('getloopscale/loopzero')
  })

  it('refuses anything that is not one repository', () => {
    for (const bad of ['getloopscale', 'a/b/c', 'https://gitlab.com/a/b', 'own er/name', ''])
      expect(repoName(bad)).toBeNull()
  })
})

describe('reading GitHub', () => {
  it('reads the stars and forks of a repository', async () => {
    const api = githubApi({
      token: 't',
      fetch: async () => json(200, { stargazers_count: 7, forks_count: 2 }),
    })
    expect(await api.counts('acme/tool')).toEqual({ stars: 7, forks: 2 })
  })

  it("includes the latest release even when GitHub's list leaves it off the first page", async () => {
    const rel = (id: number, tag: string) => ({
      id,
      tag_name: tag,
      published_at: '2026-12-01T00:00:00Z',
    })
    const api = githubApi({
      fetch: async (url) =>
        url.endsWith('/releases/latest')
          ? json(200, rel(59, 'v0.59.2'))
          : json(200, [rel(55, 'v0.55.1'), rel(54, 'v0.55.0')]),
    })
    expect((await api.releases('acme/tool')).map((r) => r.tag_name)).toEqual([
      'v0.59.2',
      'v0.55.1',
      'v0.55.0',
    ])
  })

  it('reads the releases of a repository that has never published one', async () => {
    const api = githubApi({
      fetch: async (url) =>
        url.endsWith('/releases/latest') ? json(404, { message: 'Not Found' }) : json(200, []),
    })
    expect(await api.releases('acme/tool')).toEqual([])
  })

  it('says which permission is missing when the token cannot read traffic', async () => {
    const api = githubApi({
      token: 't',
      fetch: async () => json(403, { message: 'Resource not accessible by personal access token' }),
    })
    const error = await api.views('acme/tool').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GitHubReadError)
    expect((error as GitHubReadError).status).toBe(403)
    expect((error as GitHubReadError).message).toMatch(/Administration.*read/)
  })

  it('reads the daily views, clones and referrers of the last 14 days', async () => {
    const api = githubApi({
      token: 't',
      fetch: async (url) => {
        if (url.endsWith('/traffic/views'))
          return json(200, { views: [{ timestamp: '2026-12-08T00:00:00Z', count: 9, uniques: 4 }] })
        if (url.endsWith('/traffic/clones'))
          return json(200, {
            clones: [{ timestamp: '2026-12-08T00:00:00Z', count: 3, uniques: 2 }],
          })
        return json(200, [{ referrer: 'news.ycombinator.com', count: 40, uniques: 31 }])
      },
    })
    expect(await api.views('acme/tool')).toEqual([{ day: '2026-12-08', count: 9, uniques: 4 }])
    expect(await api.clones('acme/tool')).toEqual([{ day: '2026-12-08', count: 3, uniques: 2 }])
    expect(await api.referrers('acme/tool')).toEqual([
      { referrer: 'news.ycombinator.com', views: 40, viewers: 31 },
    ])
  })

  it('fails loudly, with the address, when GitHub does not answer', async () => {
    const api = githubApi({
      token: 't',
      fetch: async () => {
        throw new Error('ECONNRESET')
      },
    })
    await expect(api.counts('acme/tool')).rejects.toThrow(/repos\/acme\/tool.*ECONNRESET/)
  })
})
