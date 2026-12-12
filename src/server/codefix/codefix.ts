import { retryOnNoResult } from '../models/settle'
import type { RepoFile } from '../publishers/github'
import { slugify } from '../writer/article'

export type Edit = { path: string; find: string; replace: string }

export class EditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EditError'
  }
}

const count = (text: string, part: string) => text.split(part).length - 1

/**
 * Applies exact search and replace edits to the files the agent read. Each passage must appear once
 * in its file, so an edit never lands in the wrong place; an empty passage creates a new file.
 */
export function applyEdits(files: ReadonlyMap<string, string>, edits: Edit[]): RepoFile[] {
  const next = new Map<string, string>()
  for (const edit of edits) {
    const current = next.get(edit.path) ?? files.get(edit.path)
    if (edit.find === '') {
      if (current !== undefined)
        throw new EditError(`${edit.path} exists; give a passage to replace`)
      next.set(edit.path, edit.replace)
      continue
    }
    if (current === undefined) throw new EditError(`${edit.path} was not read; it cannot be edited`)
    const n = count(current, edit.find)
    if (n !== 1) {
      throw new EditError(
        `${edit.path}: the passage to replace appears ${n} times; it must appear once`,
      )
    }
    next.set(
      edit.path,
      current.replace(edit.find, () => edit.replace),
    )
  }
  return [...next].map(([path, content]) => ({ path, content }))
}

/** What to fix: an audit finding or a GEO gap, in words. */
export type FixTask = { title: string; detail: string; fix: string }

export type FixOutcome =
  | { state: 'opened'; pullRequestUrl: string; summary: string }
  | { state: 'no_change'; summary: string }

/** The repository's own instructions for whoever changes it. */
const GUIDES = ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md']
/** Files the agent may read for one fix; enough for a page, its copy and its test. */
export const MAX_FILES_READ = 12
/** Source paths shown to the agent; generated and vendored files are left out. */
const SKIP =
  /(^|\/)(node_modules|\.next|out|dist|\.git|public\/.*\.(png|jpe?g|webp|gif|ico|woff2?))(\/|$)/

export const PICK_SYSTEM = `You are the coding agent of LoopGTM. You fix one problem on a company's website, in its own repository.
First, pick the files you need to read to make the fix: the page, its copy, its metadata, and the test that checks it.
Pick at most ${MAX_FILES_READ}, only from the list given. Finish by calling submit_result with "paths".`

export const EDIT_SYSTEM = `You are the coding agent of LoopGTM. You fix one problem on a company's website, in its own repository.
Follow the repository's own rules, given first. Change as little as the fix needs, keep the code style, and keep every test passing: when a test checks what you change, change the test too.
Never invent a fact, number, customer or quote; when the fix needs a fact the files do not hold, make no change and say what is missing.
Each edit names a file you were given, an exact passage of it that appears once, and its replacement. An empty passage creates a new file.
If the site already does what the fix asks, return no edits and say so in the summary.
Finish by calling submit_result with "summary" (one or two sentences for the pull request) and "edits".`

export async function runCodeFix(input: {
  task: FixTask
  listFiles: () => Promise<string[]>
  readFile: (path: string) => Promise<string | null>
  pickFiles: (prompt: {
    system: string
    message: string
    allowed: ReadonlySet<string>
  }) => Promise<string[]>
  writeEdits: (prompt: {
    system: string
    message: string
    check: (edits: Edit[]) => string[]
  }) => Promise<{ summary: string; edits: Edit[] }>
  openPullRequest: (change: {
    branch: string
    files: RepoFile[]
    commitMessage: string
    title: string
    body: string
  }) => Promise<string>
  /** Cuts short the wait before another model attempt. */
  signal?: AbortSignal
}): Promise<FixOutcome> {
  // Both model steps only read: a step that ended with no result runs again, and the pull request,
  // the one thing anybody sees, is opened once at the end (#66).
  const retry = <T>(step: () => Promise<T>) =>
    retryOnNoResult(step, input.signal ? { signal: input.signal } : {})
  const paths = (await input.listFiles()).filter((p) => !SKIP.test(p))
  const guides: string[] = []
  for (const guide of GUIDES) {
    if (!paths.includes(guide)) continue
    const text = await input.readFile(guide)
    if (text) guides.push(`### ${guide}\n\n${text}`)
  }
  const problem = [
    `Problem: ${input.task.title}`,
    `Detail: ${input.task.detail}`,
    `Suggested fix: ${input.task.fix}`,
  ].join('\n')
  const picked = await retry(() =>
    input.pickFiles({
      system: PICK_SYSTEM,
      message: [problem, '', "The repository's rules:", '', ...guides, '', 'Files:', ...paths].join(
        '\n',
      ),
      allowed: new Set(paths),
    }),
  )
  const files = new Map<string, string>()
  for (const path of picked.slice(0, MAX_FILES_READ)) {
    const text = await input.readFile(path)
    if (text !== null) files.set(path, text)
  }
  const check = (edits: Edit[]) => {
    try {
      applyEdits(files, edits)
      return []
    } catch (error) {
      return [error instanceof Error ? error.message : String(error)]
    }
  }
  const editPrompt = {
    system: EDIT_SYSTEM,
    message: [
      problem,
      '',
      "The repository's rules:",
      '',
      ...guides,
      '',
      'Files:',
      '',
      ...[...files].map(([path, text]) => `### ${path}\n\n\`\`\`\n${text}\n\`\`\``),
    ].join('\n'),
    check,
  }
  const written = await retry(() => input.writeEdits(editPrompt))
  const changed = applyEdits(files, written.edits)
  if (changed.length === 0) return { state: 'no_change', summary: written.summary }
  const title = `Fix: ${input.task.title}`
  const pullRequestUrl = await input.openPullRequest({
    branch: `fix/${slugify(input.task.title).slice(0, 60).replace(/-$/, '')}`,
    files: changed,
    commitMessage: title,
    title,
    body: [
      written.summary,
      '',
      `Problem: ${input.task.detail}`,
      '',
      'Opened by LoopGTM. Run the tests and check the page before merging.',
    ].join('\n'),
  })
  return { state: 'opened', pullRequestUrl, summary: written.summary }
}
