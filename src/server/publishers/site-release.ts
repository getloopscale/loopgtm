import { z } from 'zod'

import { client, type GitHubRepo } from './github'

/** The paths an article writes on the site: its Markdown and its images. */
export const SITE_CONTENT_PATHS = ['content/blog/', 'public/blog/'] as const

/**
 * The branches an article climbs after it is merged into the site's base branch, in order, until
 * the one the site deploys from (`SITE_GITHUB_PROMOTE`, `develop,main` by default).
 */
export function promotionBranches(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.SITE_GITHUB_PROMOTE ?? 'develop,main')
    .split(',')
    .map((b) => b.trim())
    .filter(Boolean)
}

/**
 * A branch on the way holds more than articles: code the owner has not released. Promoting it
 * would ship that code, so the article waits there until the owner releases the site.
 */
export class SiteHoldsCodeError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
    readonly files: readonly string[],
  ) {
    super(
      `${from} holds changes that are not articles, so it was not promoted to ${to}: ${files.join(', ')}`,
    )
    this.name = 'SiteHoldsCodeError'
  }
}

/** GitHub cannot merge a pull request now; trying again later may work. */
export class SiteMergeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SiteMergeError'
  }
}

const isContent = (path: string) => SITE_CONTENT_PATHS.some((prefix) => path.startsWith(prefix))

const comparison = z.object({
  ahead_by: z.number(),
  files: z.array(z.object({ filename: z.string() })).default([]),
})
const pull = z.object({ number: z.number(), html_url: z.string() })

/** The number of a pull request from its address, such as `https://github.com/o/r/pull/7`. */
function pullNumber(url: string): number {
  const match = /\/pull\/(\d+)$/.exec(url)
  if (!match) throw new SiteMergeError(`Not the address of a pull request: ${url}`)
  return Number(match[1])
}

async function merge(call: ReturnType<typeof client>, number: number) {
  const merged = await call(
    'PUT',
    `/pulls/${number}/merge`,
    { merge_method: 'merge' },
    {
      allow: [405, 409],
    },
  )
  if (merged.status === 200) return
  // 405: GitHub has not worked out whether it can merge yet, or it was merged already.
  const state = z
    .object({ merged: z.boolean() })
    .parse((await call('GET', `/pulls/${number}`)).data)
  if (!state.merged) {
    throw new SiteMergeError(
      `The site pull request ${number} could not be merged yet (HTTP ${merged.status})`,
    )
  }
}

/**
 * Merges an article's pull request into the site's base branch, then promotes the base branch up
 * `branches` with one merged pull request per step, so a site that deploys from the last branch
 * puts the article online. A step is promoted only when everything waiting in it is an article;
 * otherwise it stops with {@link SiteHoldsCodeError} and nothing past it moves.
 */
export async function shipArticle(
  repo: GitHubRepo,
  articlePullUrl: string,
  branches: readonly string[],
): Promise<{ promoted: string[] }> {
  const call = client(repo)
  await merge(call, pullNumber(articlePullUrl))
  const promoted: string[] = []
  let from = repo.base
  for (const to of branches) {
    const diff = comparison.parse(
      (await call('GET', `/compare/${encodeURIComponent(to)}...${encodeURIComponent(from)}`)).data,
    )
    if (diff.ahead_by > 0) {
      const code = diff.files.map((f) => f.filename).filter((path) => !isContent(path))
      if (code.length > 0) throw new SiteHoldsCodeError(from, to, code)
      const open = z
        .array(pull)
        .parse(
          (
            await call(
              'GET',
              `/pulls?state=open&head=${encodeURIComponent(`${repo.owner}:${from}`)}&base=${encodeURIComponent(to)}`,
            )
          ).data,
        )
      const request =
        open[0] ??
        pull.parse(
          (
            await call('POST', '/pulls', {
              title: 'Publish blog articles',
              head: from,
              base: to,
              body: `Promotes the blog articles waiting in ${from} to ${to}. Only files under ${SITE_CONTENT_PATHS.join(' and ')} change. Opened and merged by LoopGTM's autopilot.`,
            })
          ).data,
        )
      await merge(call, request.number)
      promoted.push(to)
    }
    from = to
  }
  return { promoted }
}
