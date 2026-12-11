import { figurePath, imagePathsOf } from '../writer/figures'
import { openPullRequest, type GitHubRepo, type RepoFile } from './github'

export type { GitHubRepo }

type Version = { title: string; description: string; body: string; coverAlt: string }

export type PublishableArticle = {
  slug: string
  /** YYYY-MM-DD, the date the site shows. */
  date: string
  versions: Partial<Record<'en' | 'pt-br', Version>>
  sources: { title: string; url: string }[]
  /** Slugs from the site's `content/blog/topics.json`; no line is written when there are none. */
  topics?: string[]
}

/** A YAML double-quoted scalar; JSON string escaping is valid YAML. */
const q = (value: string) => JSON.stringify(value)

/**
 * The files of one article as the site reads them: `content/blog/<lang>/<slug>.md` with its
 * frontmatter, and the cover at `public/blog/<slug>.webp`.
 */
export function articleFiles(
  article: PublishableArticle,
  cover: Uint8Array,
  figures: readonly Uint8Array[] = [],
): RepoFile[] {
  const figurePaths = figures.map((_, i) => figurePath(article.slug, i + 1))
  for (const lang of ['en', 'pt-br'] as const) {
    const body = article.versions[lang]?.body
    if (body === undefined) continue
    const shown = imagePathsOf(body)
    for (const path of figurePaths) {
      if (!shown.includes(path)) throw new Error(`The ${lang} version does not show ${path}`)
    }
  }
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
      ...(article.topics?.length ? [`topics: [${article.topics.map(q).join(', ')}]`] : []),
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
  figures.forEach((content, i) => files.push({ path: `public${figurePaths[i]}`, content }))
  return files
}

/** Commits the article on the branch `blog/<slug>` and opens a pull request into the base branch. */
export async function openArticlePullRequest(
  repo: GitHubRepo,
  article: PublishableArticle,
  cover: Uint8Array,
  figures: readonly Uint8Array[] = [],
): Promise<string> {
  const title = article.versions.en?.title ?? article.versions['pt-br']!.title
  return openPullRequest(repo, {
    branch: `blog/${article.slug}`,
    files: articleFiles(article, cover, figures),
    commitMessage: `Add the article "${title}"`,
    title: `Blog: ${title}`,
    body: [
      `Adds the article "${title}" in ${Object.keys(article.versions).join(' and ')}, with its cover${figures.length ? ` and ${figures.length} figures` : ''}.`,
      '',
      'Written by LoopGTM and approved in its queue. Merging publishes nothing until the site is deployed.',
      '',
      'Sources:',
      ...article.sources.map((s) => `- [${s.title}](${s.url})`),
    ].join('\n'),
  })
}
