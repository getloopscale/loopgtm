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
import { backendEnqueuePublish } from '../queue/enqueue'
import { addDraft, type EnqueuePublish } from '../queue/store'
import { checkCitations } from '../strategy/citations'
import { recordUsage } from '../usage/ledger'
import { checkFigures, figureSchema, imagePathsOf, withoutFigureMarks } from './figures'
import { contentIdeas } from './ideas'
import { readPageText } from './read-page'
import { writeArticle, type ArticleDraft } from './write-article'

const SEARCH_RESULTS = 8

const LINK = /\]\((https?:\/\/[^)\s]+)\)/g
const linksOf = (md: string) =>
  [...md.matchAll(LINK)]
    .map((m) => m[1])
    .sort()
    .join(' ')

/** Writes an article queued in the articles table, and puts it in the approval queue. */
export async function runWriteArticle(
  articleId: string,
  { db, signal, extendLease }: TaskContext,
  enqueue: EnqueuePublish = backendEnqueuePublish,
) {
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
    const written = await writeArticle({
      topic: article.topic,
      plan: article.plan,
      pages: crawled,
      voice: voice?.state === 'ready' ? voice.content : null,
      search: (q) => adapter(q, SEARCH_RESULTS),
      readPage: async (url) => {
        await extendLease(300)
        return readPageText(url, { fetch: (u) => screenedFetch(u, { signal }) })
      },
      generate: async ({ system, message, refs, sourceBodies }) => {
        await extendLease(900)
        const schema = z
          .object({
            title: z.string().min(10).max(110),
            description: z.string().min(50).max(200),
            markdown: z.string().min(1),
            coverPrompt: z.string().min(10).max(600),
            coverAlt: z.string().min(5).max(200),
            figures: z.array(figureSchema).max(8),
          })
          .superRefine((value, ctx) => {
            for (const issue of checkCitations(withoutFigureMarks(value.markdown), refs)) {
              ctx.addIssue({ code: 'custom', path: ['markdown'], message: issue })
            }
            for (const issue of checkFigures(value.markdown, value.figures, sourceBodies)) {
              ctx.addIssue({ code: 'custom', path: ['figures'], message: issue })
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
        const schema = z
          .object({
            title: z.string().min(5),
            description: z.string().min(20),
            body: z.string().min(1),
            coverAlt: z.string().min(5),
          })
          .superRefine((value, ctx) => {
            if (linksOf(value.body) !== linksOf(draft.body)) {
              ctx.addIssue({
                code: 'custom',
                path: ['body'],
                message:
                  'Keep every link exactly as it is, in the same places: each one is a cited source',
              })
            }
            if (imagePathsOf(value.body).join(' ') !== imagePathsOf(draft.body).join(' ')) {
              ctx.addIssue({
                code: 'custom',
                path: ['body'],
                message: 'Keep every image and its path exactly where it is: each one is a figure',
              })
            }
          })
        const run = await runForResult({
          name: 'translator',
          ledger: { agent: 'writer', projectId: article.projectId },
          system:
            'You translate a blog article from English to Brazilian Portuguese (pt-BR, never European Portuguese). Keep the Markdown, every link, every image path and every [[n]] mark exactly as they are; translate the alt text of each image and its caption. Plain, natural words; no em dashes. Finish by calling submit_result with title, description, body and coverAlt translated.',
          message: JSON.stringify(draft satisfies ArticleDraft),
          schema,
          signal,
          maxIterations: 8,
        })
        return run.result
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
    const draft = await addDraft(db, enqueue, {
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
