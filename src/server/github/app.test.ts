import { generateKeyPairSync, verify } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  appJwt,
  createGitHubApp,
  GitHubAppNotInstalledError,
  PrivateKeyInvalidError,
  PrivateKeyUnreadableError,
} from './app'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()

function keyFile(content = PEM) {
  const path = join(mkdtempSync(join(tmpdir(), 'github-app-')), 'app.pem')
  writeFileSync(path, content)
  return path
}

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>

type Call = { method: string; url: string; auth: string | null; body: unknown }

/** A GitHub that knows one installation (42) on acme/site, and mints tokens that expire in an hour. */
function fakeGitHub(clock: { now: number }, opts: { installed?: boolean } = {}) {
  const calls: Call[] = []
  let minted = 0
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const auth = new Headers(init?.headers).get('authorization')
    calls.push({ method, url, auth, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url === 'https://api.github.com/repos/acme/site/installation') {
      return opts.installed === false
        ? Response.json({ message: 'Not Found' }, { status: 404 })
        : Response.json({ id: 42 })
    }
    if (url === 'https://api.github.com/app/installations/42/access_tokens' && method === 'POST') {
      minted += 1
      return Response.json(
        {
          token: `ghs_${minted}`,
          expires_at: new Date(clock.now + 60 * 60_000).toISOString(),
        },
        { status: 201 },
      )
    }
    return Response.json({ message: 'no route' }, { status: 500 })
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

describe('the GitHub App JWT', () => {
  it('carries iat a minute back, exp nine minutes ahead and the app id, signed RS256', () => {
    const now = Date.UTC(2026, 11, 11, 19, 15, 0)
    const jwt = appJwt('123456', privateKey, now)
    const [header, payload, signature] = jwt.split('.') as [string, string, string]

    expect(decode(header)).toEqual({ alg: 'RS256', typ: 'JWT' })
    const seconds = now / 1000
    expect(decode(payload)).toEqual({ iat: seconds - 60, exp: seconds + 540, iss: 123456 })
    const signed = verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      publicKey,
      Buffer.from(signature, 'base64url'),
    )
    expect(signed).toBe(true)
  })
})

describe('installation tokens', () => {
  it('reuses a token until five minutes before it expires, then mints a new one', async () => {
    const clock = { now: Date.UTC(2026, 11, 11, 19, 0, 0) }
    const github = fakeGitHub(clock)
    const app = createGitHubApp({
      appId: '123456',
      slug: 'loopgtm',
      privateKeyFile: keyFile(),
      fetch: github.fetch,
      now: () => clock.now,
    })

    const first = await app.repoToken('acme', 'site')
    clock.now += 54 * 60_000
    const reused = await app.repoToken('acme', 'site')
    clock.now += 2 * 60_000
    const renewed = await app.repoToken('acme', 'site')

    expect([first, reused, renewed]).toEqual(['ghs_1', 'ghs_1', 'ghs_2'])
  })

  it('asks for a token scoped to the one repository, signed with the app JWT', async () => {
    const clock = { now: Date.UTC(2026, 11, 11, 19, 0, 0) }
    const github = fakeGitHub(clock)
    const app = createGitHubApp({
      appId: '123456',
      slug: 'loopgtm',
      privateKeyFile: keyFile(),
      fetch: github.fetch,
      now: () => clock.now,
    })

    await app.repoToken('acme', 'site')

    const mint = github.calls.find((c) => c.url.endsWith('/access_tokens'))
    expect(mint?.body).toEqual({ repositories: ['site'] })
    expect(mint?.auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
  })

  it('names the install link when the App is not installed on the repository', async () => {
    const clock = { now: Date.UTC(2026, 11, 11, 19, 0, 0) }
    const github = fakeGitHub(clock, { installed: false })
    const app = createGitHubApp({
      appId: '123456',
      slug: 'loopgtm',
      privateKeyFile: keyFile(),
      fetch: github.fetch,
      now: () => clock.now,
    })

    const error = await app.repoToken('acme', 'site').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(GitHubAppNotInstalledError)
    expect((error as Error).message).toContain('acme/site')
    expect((error as Error).message).toContain('https://github.com/apps/loopgtm/installations/new')
  })

  it('says the private key cannot be read, naming the repository', async () => {
    const app = createGitHubApp({
      appId: '123456',
      slug: 'loopgtm',
      privateKeyFile: '/nonexistent/loopgtm-app.pem',
      fetch: fakeGitHub({ now: 0 }).fetch,
    })

    const error = await app.repoToken('acme', 'site').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PrivateKeyUnreadableError)
    expect((error as Error).message).toContain('acme/site')
    expect((error as Error).message).toContain('/nonexistent/loopgtm-app.pem')
  })

  it('says the private key is not a valid PEM, naming the repository', async () => {
    const app = createGitHubApp({
      appId: '123456',
      slug: 'loopgtm',
      privateKeyFile: keyFile('not a key'),
      fetch: fakeGitHub({ now: 0 }).fetch,
    })

    const error = await app.repoToken('acme', 'site').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PrivateKeyInvalidError)
    expect((error as Error).message).toContain('acme/site')
  })
})

describe('the repositories the App reaches', () => {
  it('pages through every installation and stops at the cap', async () => {
    const pages: Record<string, unknown> = {
      'https://api.github.com/app/installations?per_page=100&page=1': [{ id: 1 }, { id: 2 }],
      'https://api.github.com/installation/repositories?per_page=100&page=1#1': {
        repositories: Array.from({ length: 100 }, (_, i) => repoJson('one', `r${i}`)),
      },
      'https://api.github.com/installation/repositories?per_page=100&page=2#1': {
        repositories: [repoJson('one', 'last')],
      },
      'https://api.github.com/installation/repositories?per_page=100&page=1#2': {
        repositories: [repoJson('two', 'site')],
      },
    }
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const auth = new Headers(init?.headers).get('authorization') ?? ''
      const mint = /\/app\/installations\/(\d+)\/access_tokens$/.exec(url)
      if (mint) {
        return Response.json(
          { token: `inst-${mint[1]}`, expires_at: '2099-01-01T00:00:00Z' },
          { status: 201 },
        )
      }
      const key = url.includes('/installation/repositories')
        ? `${url}#${auth.replace('Bearer inst-', '')}`
        : url
      return Response.json(pages[key] ?? (key.includes('repositories') ? { repositories: [] } : []))
    }) as typeof globalThis.fetch
    const app = createGitHubApp({
      appId: '1',
      slug: 'loopgtm',
      privateKeyFile: keyFile(),
      fetch,
    })

    const all = await app.reachableRepos(200)
    const capped = await app.reachableRepos(50)

    expect(all.repos.map((r) => `${r.owner}/${r.name}`)).toEqual([
      ...Array.from({ length: 100 }, (_, i) => `one/r${i}`),
      'one/last',
      'two/site',
    ])
    expect(all.truncated).toBe(false)
    expect(all.repos[0]).toEqual({
      owner: 'one',
      name: 'r0',
      defaultBranch: 'main',
      private: true,
    })
    expect(capped.repos).toHaveLength(50)
    expect(capped.truncated).toBe(true)
  })
})

function repoJson(owner: string, name: string) {
  return { name, owner: { login: owner }, default_branch: 'main', private: true }
}
