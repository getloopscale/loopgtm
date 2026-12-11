import { and, desc, eq } from 'drizzle-orm'
import { resolveWebSearchAdapter, screenedFetch } from 'loopzero-agents/tools'
import { generateImage } from 'loopzero-sdk'
import { z } from 'zod'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { articles, documents, pages, projects } from '../db/schema'
import { renderFigure } from '../images/figure'
import { saveImage } from '../images/library'
import { agentModel } from '../models/model'
import { runForResult } from '../models/run'
import { siteRepo } from '../publishers/github'
import { addDraft } from '../queue/store'
import { checkCitations } from '../strategy/citations'
import { recordUsage } from '../usage/ledger'
import { checkFigures, figureSchema, withoutFigureMarks } from './figures'
import { contentIdeas } from './ideas'
import { readPageText } from './read-page'
import { checkReaderText } from './reader-text'
import { articleTopicsSchema, siteTopics } from './topics'
import { translateArticle } from './translate'
import { writeArticle } from './write-article'

const SEARCH_RESULTS = 8

/** Writes an article queued in the articles table, and puts it in the approval queue. */
export async function runWriteArticle(articleId: string, { db, signal, extendLease }: TaskContext) {
  const [article] = await db.select().from(articles).where(eq(articles.id, articleId))
  if (!article) throw new Error(`Article ${articleId} does not exist`)
  const [project] = await db.select().from(projects).where(eq(projects.id, article.projectId))
  try {
    const crawled = await db.select().from(pages).where(eq(pages.projectId, article.projectId))
    const [voice] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.projectId, article.projectId), eq(documents.kind, 'brand-voice')))
    const search = resolveWebSearchAdapter(process.env)
    if (!search.adapter) throw new Error(`Web search is off: ${search.offReason}`)
    const adapter = search.adapter
    const topics = await siteTopics(siteRepo())
    const written = await writeArticle({
      topic: article.topic,
      plan: article.plan,
      pages: crawled,
      voice: voice?.state === 'ready' ? voice.content : null,
      topics,
      search: (q) => adapter(q, SEARCH_RESULTS),
      readPage: async (url) => {
        await extendLease(300)
        return readPageText(url, { fetch: (u) => screenedFetch(u, { signal }) })
      },
      generate: async ({ system, message, refs, sourceBodies, topics: offered }) => {
        await extendLease(900)
        // Required only when the site lists topics; otherwise the writer is not asked and sends none.
        const topicsField: z.ZodType<string[] | undefined> = offered.length
          ? articleTopicsSchema(offered)
          : z.array(z.string()).max(0).optional()
        const schema = z
          .object({
            title: z.string().min(10).max(110),
            description: z.string().min(50).max(200),
            markdown: z.string().min(1),
            coverPrompt: z.string().min(10).max(600),
            coverAlt: z.string().min(5).max(200),
            figures: z.array(figureSchema).max(8),
            topics: topicsField,
          })
          .superRefine((value, ctx) => {
            for (const issue of checkCitations(withoutFigureMarks(value.markdown), refs)) {
              ctx.addIssue({ code: 'custom', path: ['markdown'], message: issue })
            }
            for (const issue of checkFigures(value.markdown, value.figures, sourceBodies)) {
              ctx.addIssue({ code: 'custom', path: ['figures'], message: issue })
            }
            for (const issue of checkReaderText(value.markdown)) {
              ctx.addIssue({ code: 'custom', path: ['markdown'], message: issue })
            }
          })
        const run = await runForResult({
          name: 'writer',
          ledger: { agent: 'writer', projectId: article.projectId },
          system,
          message,
          schema,
          signal,
          maxIterations: 8,
        })
        return run.result
      },
      translate: async (draft) => {
        await extendLease(900)
        return translateArticle(draft, { projectId: article.projectId, signal })
      },
      cover: async (prompt) => {
        await extendLease(300)
        const image = await generateImage({
          route: 'chatgpt',
          model: agentModel().split('/').pop(),
          prompt: `${prompt}. Flat illustration, wide 16:9 composition, no text or letters.`,
          signal,
        })
        await recordUsage(db, {
          projectId: article.projectId,
          agent: 'writer',
          kind: 'model',
          provider: 'openai-chatgpt',
          model: 'image_generation',
          inputTokens: 0,
          outputTokens: 0,
          costUsd: null,
        })
        return { bytes: image.image, mimeType: image.mimeType }
      },
      drawFigure: (figure) => renderFigure(figure),
    })
    const cover = await saveImage(db, {
      projectId: article.projectId,
      origin: 'generated',
      bytes: written.cover.bytes,
      prompt: written.cover.prompt,
      alt: written.versions.en.coverAlt,
    })
    const figures = []
    for (const figure of written.figures) {
      figures.push(
        await saveImage(db, {
          projectId: article.projectId,
          origin: 'generated',
          bytes: figure.bytes,
          alt: figure.alt,
        }),
      )
    }
    const draft = await addDraft(db, {
      projectId: article.projectId,
      agent: 'writer',
      channel: 'blog',
      title: written.versions.en.title,
      body: written.versions.en.body,
      media: [cover, ...figures].map((image) => ({
        url: `/api/images/${image.id}`,
        alt: image.alt ?? '',
      })),
      rationale: `Answers "${article.topic}" on ${project?.siteUrl ?? 'the site'}, in English and Brazilian Portuguese.`,
      payload: { articleId },
    })
    await db
      .update(articles)
      .set({
        state: 'ready',
        slug: written.slug,
        versions: written.versions,
        sources: written.sources,
        coverImageId: cover.id,
        figureImageIds: figures.map((f) => f.id),
        topics: written.topics,
        draftId: draft.id,
        finishedAt: new Date(),
      })
      .where(eq(articles.id, articleId))
    return `Wrote "${written.versions.en.title}" with ${written.sources.length} sources; it waits in the approval queue.`
  } catch (error) {
    await db
      .update(articles)
      .set({
        state: 'failed',
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date(),
      })
      .where(eq(articles.id, articleId))
    throw error
  }
}

export async function listArticles(db: Database, projectId: string) {
  return db
    .select()
    .from(articles)
    .where(eq(articles.projectId, projectId))
    .orderBy(desc(articles.createdAt))
}

/** Queues an article: the row now, the writing as a job. */
export async function queueArticle(
  db: Database,
  input: { projectId: string; topic: string; plan?: string | null },
  enqueueJob: (articleId: string) => Promise<void> | void,
) {
  const [row] = await db
    .insert(articles)
    .values({ projectId: input.projectId, topic: input.topic, plan: input.plan ?? null })
    .returning()
  await enqueueJob(row!.id)
  return row!
}

/** The content strategy's ideas, each marked with the article already written for it, if any. */
export async function articleIdeas(db: Database, projectId: string) {
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, 'content-strategy')))
  if (!doc || doc.state !== 'ready') return []
  const written = await listArticles(db, projectId)
  return contentIdeas(doc.content).map((idea) => ({
    ...idea,
    articleId: written.find((a) => a.topic === idea.question && a.state !== 'failed')?.id ?? null,
  }))
}

/** For an automation: writes the first idea of the content strategy that has no article yet. */
export async function runNextArticle(projectId: string, ctx: TaskContext) {
  const next = (await articleIdeas(ctx.db, projectId)).find((i) => !i.articleId)
  if (!next) return 'Every idea of the content strategy already has an article.'
  const row = await queueArticle(
    ctx.db,
    { projectId, topic: next.question, plan: next.plan },
    () => {},
  )
  return runWriteArticle(row.id, ctx)
}
