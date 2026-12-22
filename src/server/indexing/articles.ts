/**
 * Getting a published article into Google. Once the article is online, LoopGTM tells Google the
 * sitemap changed, through the Search Console API. A while later it asks the URL Inspection API
 * whether each version of the article is indexed, and tells the owner in Slack about the ones that
 * are not, with a link to request indexing by hand (Google has no API for that button on a blog).
 * The site's own deploy already sends every page to IndexNow for Bing and the engines that use it.
 */
import { and, asc, eq, gte, isNotNull, isNull, lte } from 'drizzle-orm'

import { blogArticleUrls } from '../../shared/brave'
import type { Database } from '../db'
import { articles, drafts, projects, slackWorkspaces } from '../db/schema'
import { googleAccessToken } from '../google/oauth'
import {
  inspectUrl,
  searchConsoleSite,
  submitSitemap,
  type IndexVerdict,
} from '../google/search-console'

/** An article published longer ago than this is left alone: the sitemap has long been read. */
export const SUBMIT_WITHIN_MS = 7 * 86_400_000
/**
 * How long Google gets between the submission and the check. A choice, not a measured figure:
 * long enough that a page missing then is worth a person's look.
 */
export const CHECK_AFTER_MS = 36 * 3_600_000

/** Raised when an article cannot be submitted or checked at all; the job tries again. */
export class ArticleIndexError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ArticleIndexError'
  }
}

/** The published blog articles that are online and whose sitemap Google was not told about yet. */
export async function articlesToSubmit(
  db: Database,
  isLive: (url: string) => Promise<boolean>,
  now = new Date(),
): Promise<string[]> {
  const rows = await db
    .select({ id: articles.id, siteUrl: projects.siteUrl, slug: articles.slug })
    .from(articles)
    .innerJoin(drafts, eq(drafts.id, articles.draftId))
    .innerJoin(projects, eq(projects.id, articles.projectId))
    .where(
      and(
        eq(drafts.channel, 'blog'),
        eq(drafts.status, 'published'),
        isNull(articles.indexSubmittedAt),
        isNotNull(articles.slug),
        gte(drafts.publishedAt, new Date(now.getTime() - SUBMIT_WITHIN_MS)),
      ),
    )
  const ready: string[] = []
  for (const row of rows) {
    if (!row.siteUrl || !row.slug) continue
    if (await isLive(blogArticleUrls(row.siteUrl, row.slug)[0]!)) ready.push(row.id)
  }
  return ready
}

/** The submitted articles whose pages are due a check in Google's index. */
export async function articlesToCheck(db: Database, now = new Date()): Promise<string[]> {
  const rows = await db
    .select({ id: articles.id })
    .from(articles)
    .where(
      and(
        isNotNull(articles.indexSubmittedAt),
        isNull(articles.indexCheckedAt),
        lte(articles.indexSubmittedAt, new Date(now.getTime() - CHECK_AFTER_MS)),
      ),
    )
  return rows.map((r) => r.id)
}

export type IndexDeps = {
  token?: () => Promise<string>
  fetch?: typeof globalThis.fetch
  now?: () => Date
}

async function articleSite(db: Database, articleId: string, deps: IndexDeps) {
  const [row] = await db
    .select({
      projectId: articles.projectId,
      slug: articles.slug,
      versions: articles.versions,
      title: drafts.title,
      siteUrl: projects.siteUrl,
    })
    .from(articles)
    .innerJoin(projects, eq(projects.id, articles.projectId))
    .leftJoin(drafts, eq(drafts.id, articles.draftId))
    .where(eq(articles.id, articleId))
  if (!row) throw new ArticleIndexError(`Article ${articleId} no longer exists`)
  if (!row.siteUrl || !row.slug) {
    throw new ArticleIndexError(`Article ${articleId} has no site address or slug`)
  }
  const token = await (deps.token ?? googleAccessToken)()
  const site = await searchConsoleSite(token, row.siteUrl, deps.fetch)
  if (!site) {
    throw new ArticleIndexError(
      `The Google account connected in Setup has no verified Search Console property for ${row.siteUrl}`,
    )
  }
  const [en, pt] = blogArticleUrls(row.siteUrl, row.slug)
  const urls = [en!, ...(row.versions?.['pt-br'] ? [pt!] : [])]
  return { ...row, token, site, urls, sitemap: new URL('/sitemap.xml', row.siteUrl).href }
}

/** Tells Google the site's sitemap changed, and notes when, so it is done once per article. */
export async function submitArticleIndex(
  db: Database,
  articleId: string,
  deps: IndexDeps = {},
): Promise<void> {
  const article = await articleSite(db, articleId, deps)
  await submitSitemap(article.token, article.site, article.sitemap, deps.fetch)
  await db
    .update(articles)
    .set({ indexSubmittedAt: (deps.now ?? (() => new Date()))() })
    .where(eq(articles.id, articleId))
  console.log(
    JSON.stringify({ event: 'article_sitemap_submitted', articleId, sitemap: article.sitemap }),
  )
}

/** The owner's Slack message about pages Google has not indexed yet; null when all are in. */
export function missingPagesMessage(
  title: string,
  site: string,
  verdicts: readonly IndexVerdict[],
): string | null {
  const missing = verdicts.filter((v) => !v.indexed)
  if (missing.length === 0) return null
  const inspector = `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(site)}`
  return [
    `"${title}" is not in Google yet, ${Math.round(CHECK_AFTER_MS / 3_600_000)} hours after its sitemap was sent:`,
    ...missing.map((v) => `• ${v.url} (${v.coverage})`),
    `Open Search Console (${inspector}), paste each address and press "Request indexing".`,
  ].join('\n')
}

/**
 * Checks each version of the article in Google's index and, when one is missing, tells the owner
 * in Slack. The check is noted either way, so it runs once.
 */
export async function checkArticleIndex(
  db: Database,
  articleId: string,
  tell: (teamId: string, text: string) => Promise<unknown>,
  deps: IndexDeps = {},
): Promise<IndexVerdict[]> {
  const article = await articleSite(db, articleId, deps)
  const verdicts: IndexVerdict[] = []
  for (const url of article.urls) {
    verdicts.push(await inspectUrl(article.token, article.site, url, deps.fetch))
  }
  const text = missingPagesMessage(article.title ?? article.slug!, article.site, verdicts)
  if (text) {
    const [workspace] = await db
      .select({ teamId: slackWorkspaces.teamId })
      .from(slackWorkspaces)
      .where(eq(slackWorkspaces.projectId, article.projectId))
      .orderBy(asc(slackWorkspaces.installedAt))
      .limit(1)
    if (!workspace) {
      throw new ArticleIndexError(
        `Pages of article ${articleId} are not indexed and the project has no Slack to say so`,
      )
    }
    await tell(workspace.teamId, text)
  }
  await db
    .update(articles)
    .set({ indexCheckedAt: (deps.now ?? (() => new Date()))() })
    .where(eq(articles.id, articleId))
  console.log(JSON.stringify({ event: 'article_index_checked', articleId, verdicts }))
  return verdicts
}
