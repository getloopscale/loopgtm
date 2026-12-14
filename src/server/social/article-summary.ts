import { and, asc, eq, sql } from 'drizzle-orm'

import { blogArticleUrls } from '../../shared/brave'
import type { Database } from '../db'
import { articles, bots, drafts, projects } from '../db/schema'
import { queueSocialPosts } from './drafts'

/**
 * The handle of the team's X specialist: the first enabled bot that queues X posts it writes. Its
 * name goes on the X cards the agents write for the team (article summaries, release posts), so the
 * owner sees one bot answer for the account. Null when the team has none.
 */
export async function xSpecialist(db: Database, projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ handle: bots.handle })
    .from(bots)
    .where(
      and(
        eq(bots.projectId, projectId),
        eq(bots.enabled, true),
        sql`${bots.tools} @> '["queue_x_post"]'::jsonb`,
      ),
    )
    .orderBy(asc(bots.createdAt))
    .limit(1)
  return row?.handle ?? null
}

/**
 * The handle of the bot that writes the team's LinkedIn posts: the first enabled bot with the
 * `linkedin-posts` task, a bot the owner added (such as Ledger) before a preset one that also has
 * the task. Null when the team has none.
 */
export async function linkedinSpecialist(db: Database, projectId: string): Promise<string | null> {
  const [row] = await db
    .select({ handle: bots.handle })
    .from(bots)
    .where(
      and(
        eq(bots.projectId, projectId),
        eq(bots.enabled, true),
        sql`${bots.tasks} @> '["linkedin-posts"]'::jsonb`,
      ),
    )
    .orderBy(asc(bots.preset), asc(bots.createdAt))
    .limit(1)
  return row?.handle ?? null
}

/**
 * Puts one post that sums up a blog article in the approval queue: on X a thread with the
 * article's address alone in its last post, on LinkedIn a post whose first comment carries it. It
 * runs when the blog card is published, which opens the pull request on the site; the summary goes
 * to the owner only once the article answers. A LinkedIn post written in Brazilian Portuguese sums
 * up the article's Portuguese version and points to its page, when the article has one. Returns how
 * many cards were queued: 0 when the article already has a summary on that channel or has no
 * English version.
 */
export async function queueArticleSummary(
  db: Database,
  articleId: string,
  channel: 'x' | 'linkedin',
  deps: Omit<Parameters<typeof queueSocialPosts>[3], 'article' | 'release' | 'agent'>,
): Promise<number> {
  const [row] = await db
    .select({
      article: articles,
      siteUrl: projects.siteUrl,
      language: projects.language,
      linkedinLanguage: projects.linkedinLanguage,
      linkedinArticleSummaries: projects.linkedinArticleSummaries,
    })
    .from(articles)
    .innerJoin(projects, eq(projects.id, articles.projectId))
    .where(eq(articles.id, articleId))
  if (!row) throw new Error(`Article ${articleId} does not exist`)
  // The specialist plans the LinkedIn week itself and picks the articles worth a post.
  if (channel === 'linkedin' && !row.linkedinArticleSummaries) return 0
  const { article, siteUrl } = row
  const en = article.versions?.en
  if (!article.slug || !en) return 0
  const [enUrl, ptUrl] = blogArticleUrls(siteUrl, article.slug)
  const pt = article.versions?.['pt-br']
  const inPortuguese =
    channel === 'linkedin' && (row.linkedinLanguage ?? row.language) === 'pt-BR' && pt
  const version = inPortuguese ? pt : en
  const url = inPortuguese ? ptUrl! : enUrl!
  const [existing] = await db
    .select({ id: drafts.id })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, article.projectId),
        eq(drafts.channel, channel),
        sql`${drafts.payload}->>'article' = ${url}`,
      ),
    )
    .limit(1)
  if (existing) return 0
  const specialist =
    channel === 'x'
      ? await xSpecialist(db, article.projectId)
      : await linkedinSpecialist(db, article.projectId)
  return queueSocialPosts(db, article.projectId, channel, {
    ...deps,
    agent: specialist ?? channel,
    article: { title: version.title, url, description: version.description, body: version.body },
  })
}
