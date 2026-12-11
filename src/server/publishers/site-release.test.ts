import { describe, expect, it } from 'vitest'

import type { GitHubRepo } from './github'
import { shipArticle, SiteHoldsCodeError } from './site-release'

type Call = { method: string; path: string; body?: unknown }

/** A fake GitHub that answers by method and path, and records every call. */
function fakeGitHub(answers: Record<string, { status?: number; data: unknown }>) {
  const calls: Call[] = []
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace('https://api.github.com/repos/acme/site', '')
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const answer = answers[`${method} ${path}`]
    if (!answer) throw new Error(`unexpected ${method} ${path}`)
    return new Response(JSON.stringify(answer.data), { status: answer.status ?? 200 })
  }
  const repo: GitHubRepo = { owner: 'acme', name: 'site', base: 'workspace', token: 't', fetch }
  return { repo, calls }
}

const blogFiles = {
  ahead_by: 1,
  files: [{ filename: 'content/blog/en/a.md' }, { filename: 'public/blog/a.webp' }],
}

describe('putting a merged article on the live site', () => {
  it('merges the article and promotes it to main when only blog files wait', async () => {
    const { repo, calls } = fakeGitHub({
      'PUT /pulls/7/merge': { data: { merged: true } },
      'GET /compare/develop...workspace': { data: blogFiles },
      'GET /pulls?state=open&head=acme%3Aworkspace&base=develop': { data: [] },
      'POST /pulls': { status: 201, data: { number: 8, html_url: 'https://github.com/p/8' } },
      'PUT /pulls/8/merge': { data: { merged: true } },
      'GET /compare/main...develop': { data: blogFiles },
      'GET /pulls?state=open&head=acme%3Adevelop&base=main': {
        data: [{ number: 9, html_url: 'https://github.com/p/9' }],
      },
      'PUT /pulls/9/merge': { data: { merged: true } },
    })

    const shipped = await shipArticle(repo, 'https://github.com/acme/site/pull/7', [
      'develop',
      'main',
    ])

    expect(shipped).toEqual({ promoted: ['develop', 'main'] })
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.path)).toEqual([
      '/pulls/7/merge',
      '/pulls/8/merge',
      '/pulls/9/merge',
    ])
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      head: 'workspace',
      base: 'develop',
    })
  })

  it('stops before promoting when the branch holds code that was not released', async () => {
    const { repo, calls } = fakeGitHub({
      'PUT /pulls/7/merge': { data: { merged: true } },
      'GET /compare/develop...workspace': {
        data: { ahead_by: 2, files: [...blogFiles.files, { filename: 'app/page.tsx' }] },
      },
    })

    const shipping = shipArticle(repo, 'https://github.com/acme/site/pull/7', ['develop', 'main'])

    await expect(shipping).rejects.toThrow(SiteHoldsCodeError)
    await expect(shipping).rejects.toThrow(/app\/page\.tsx/)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('skips a step that has nothing to promote', async () => {
    const { repo } = fakeGitHub({
      'PUT /pulls/7/merge': { status: 405, data: { message: 'Pull Request is not mergeable' } },
      'GET /pulls/7': { data: { merged: true } },
      'GET /compare/develop...workspace': { data: { ahead_by: 0, files: [] } },
      'GET /compare/main...develop': { data: { ahead_by: 0, files: [] } },
    })

    expect(
      await shipArticle(repo, 'https://github.com/acme/site/pull/7', ['develop', 'main']),
    ).toEqual({ promoted: [] })
  })

  it('fails, to be tried again, while GitHub cannot merge the article yet', async () => {
    const { repo } = fakeGitHub({
      'PUT /pulls/7/merge': { status: 405, data: { message: 'Pull Request is not mergeable' } },
      'GET /pulls/7': { data: { merged: false } },
    })

    await expect(
      shipArticle(repo, 'https://github.com/acme/site/pull/7', ['develop', 'main']),
    ).rejects.toThrow(/pull request 7 could not be merged/)
  })
})
