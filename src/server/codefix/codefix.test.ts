import { NoResultSubmittedError } from 'loopzero-agents'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NoResultError } from '../models/settle'
import { applyEdits, EditError, runCodeFix } from './codefix'

describe('applyEdits', () => {
  const files = new Map([['app/page.tsx', 'const title = "Old"\nconst a = 1\nconst a = 1\n']])

  it('replaces each exact passage once and returns the changed files', () => {
    expect(applyEdits(files, [{ path: 'app/page.tsx', find: '"Old"', replace: '"New"' }])).toEqual([
      { path: 'app/page.tsx', content: 'const title = "New"\nconst a = 1\nconst a = 1\n' },
    ])
  })

  it('creates a file when the passage to find is empty and the file does not exist', () => {
    expect(applyEdits(files, [{ path: 'public/llms.txt', find: '', replace: '# Site\n' }])).toEqual(
      [{ path: 'public/llms.txt', content: '# Site\n' }],
    )
  })

  it('refuses a passage that is missing or appears more than once, naming the file', () => {
    expect(() => applyEdits(files, [{ path: 'app/page.tsx', find: 'nope', replace: 'x' }])).toThrow(
      EditError,
    )
    expect(() =>
      applyEdits(files, [{ path: 'app/page.tsx', find: 'const a = 1', replace: 'x' }]),
    ).toThrow(/app\/page.tsx.*2 times/)
    expect(() => applyEdits(files, [{ path: 'other.ts', find: 'x', replace: 'y' }])).toThrow(
      /other.ts was not read/,
    )
  })
})

describe('runCodeFix', () => {
  const repo = {
    'CLAUDE.md': 'Rule: copy lives in i18n/en.ts.',
    'i18n/en.ts': 'export const en = { title: "LoopScale" }\n',
    'app/page.tsx': 'export default 1\n',
  } as Record<string, string>

  it('reads the repository rules and the files the agent picks, and opens a pull request with its edits', async () => {
    const seen: string[] = []
    let opened:
      { branch: string; files: { path: string }[]; title: string; body: string } | undefined
    const result = await runCodeFix({
      task: {
        title: 'Home page title is too short',
        detail: 'The title has 9 characters.',
        fix: 'Lengthen it.',
      },
      listFiles: async () => Object.keys(repo),
      readFile: async (path) => repo[path] ?? null,
      pickFiles: async ({ message }) => {
        seen.push(message)
        return ['i18n/en.ts']
      },
      writeEdits: async ({ message, check }) => {
        seen.push(message)
        const edits = [
          {
            path: 'i18n/en.ts',
            find: '"LoopScale"',
            replace: '"LoopScale: hosting for AI agents"',
          },
        ]
        expect(check(edits)).toEqual([])
        return { summary: 'Lengthened the home title.', edits }
      },
      openPullRequest: async (change) => {
        opened = change
        return 'https://github.com/o/r/pull/9'
      },
    })
    expect(seen[0]).toContain('Rule: copy lives in i18n/en.ts.')
    expect(seen[0]).toContain('app/page.tsx')
    expect(seen[1]).toContain('export const en = { title: "LoopScale" }')
    expect(opened?.branch).toBe('fix/home-page-title-is-too-short')
    expect(opened?.files).toEqual([
      {
        path: 'i18n/en.ts',
        content: 'export const en = { title: "LoopScale: hosting for AI agents" }\n',
      },
    ])
    expect(opened?.body).toContain('Lengthened the home title.')
    expect(result).toEqual({
      state: 'opened',
      pullRequestUrl: 'https://github.com/o/r/pull/9',
      summary: 'Lengthened the home title.',
    })
  })

  it('opens nothing when the agent finds nothing to change', async () => {
    const result = await runCodeFix({
      task: { title: 'Fine already', detail: 'd', fix: 'f' },
      listFiles: async () => Object.keys(repo),
      readFile: async (path) => repo[path] ?? null,
      pickFiles: async () => [],
      writeEdits: async () => ({ summary: 'The site already does this.', edits: [] }),
      openPullRequest: async () => {
        throw new Error('must not open')
      },
    })
    expect(result).toEqual({ state: 'no_change', summary: 'The site already does this.' })
  })
})

describe('runCodeFix when the model gives no answer', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const repo = { 'i18n/en.ts': 'export const en = { title: "LoopScale" }\n' } as Record<
    string,
    string
  >
  // Seen in production on 2026-12-11 (#66): the provider ended the turn with no submit_result call.
  const emptyReply = () => new NoResultError({ finishReason: 'stop', cost: 0, tokens: 0 })
  const edits = [{ path: 'i18n/en.ts', find: '"LoopScale"', replace: '"LoopScale hosting"' }]

  function fixWith(overrides: Partial<Parameters<typeof runCodeFix>[0]>) {
    return runCodeFix({
      task: { title: 'Home title too short', detail: 'd', fix: 'f' },
      listFiles: async () => Object.keys(repo),
      readFile: async (path) => repo[path] ?? null,
      pickFiles: async () => ['i18n/en.ts'],
      writeEdits: async () => ({ summary: 'Lengthened the title.', edits }),
      openPullRequest: async () => 'https://github.com/o/r/pull/1',
      ...overrides,
    })
  }

  it('retries a run that ended with no result and opens the pull request once', async () => {
    vi.useFakeTimers()
    let picks = 0
    const opened: string[] = []
    const fixing = fixWith({
      pickFiles: async () => {
        picks += 1
        if (picks === 1) throw emptyReply()
        return ['i18n/en.ts']
      },
      openPullRequest: async (change) => {
        opened.push(change.branch)
        return 'https://github.com/o/r/pull/1'
      },
    })
    await vi.runAllTimersAsync()
    const outcome = await fixing
    expect(outcome).toEqual({
      state: 'opened',
      pullRequestUrl: 'https://github.com/o/r/pull/1',
      summary: 'Lengthened the title.',
    })
    expect(picks).toBe(2)
    expect(opened).toEqual(['fix/home-title-too-short'])
  })

  it('says the model gave no answer after three attempts and opens nothing', async () => {
    vi.useFakeTimers()
    let writes = 0
    const fixing = fixWith({
      writeEdits: async () => {
        writes += 1
        throw emptyReply()
      },
      openPullRequest: async () => {
        throw new Error('must not open')
      },
    })
    const failed = expect(fixing).rejects.toThrow('The model gave no answer after 3 attempts.')
    await vi.runAllTimersAsync()
    await failed
    expect(writes).toBe(3)
  })

  it('fails at once when the model kept submitting results the schema refused', async () => {
    let picks = 0
    const fixing = fixWith({
      pickFiles: async () => {
        picks += 1
        throw new NoResultSubmittedError('submit_result', 2)
      },
    })
    await expect(fixing).rejects.toBeInstanceOf(NoResultSubmittedError)
    expect(picks).toBe(1)
  })
})

describe('pageName', () => {
  it('names the root the home page, so the branch of its fix still says which page', async () => {
    const { pageName } = await import('./store')
    expect(pageName('https://site.example/')).toBe('the home page')
    expect(pageName('https://site.example/pt-br/precos/')).toBe('/pt-br/precos/')
    // The first import of the store loads the database layer, which takes seconds under a full run.
  }, 30_000)
})
