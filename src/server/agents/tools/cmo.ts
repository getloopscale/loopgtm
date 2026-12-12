import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { projectAnalytics } from '../../analytics/project'
import { latestAudit } from '../../audit/run'
import { geoHistory } from '../../geo/store'
import { topNews } from '../../news/store'
import { rankHistory } from '../../ranks/store'
import { brandChatTools } from '../../brand/tools'
import { queueVideo } from '../../video/make'
import { queueArticle } from '../../writer/run'
import { CodeFixError, queueCodeFix } from '../../codefix/store'
import { listProjects, pendingCards, readDocument, searchPages } from '../../cmo/knowledge'
import { getDb } from '../../db'
import { jobBackend } from '../../db/job-backend'
import { GoogleAdsScopeMissingError } from '../../google/keyword-planner'
import { GoogleNotConnectedError } from '../../google/oauth'
import { KeywordPlannerNotConfiguredError, researchKeywords } from '../../keywords/research'
import { DOCUMENT_KINDS, type DocumentKind } from '../../strategy/kinds'
import { runXSearch, xSearchConfig } from '../../xsearch/search'

const KINDS = DOCUMENT_KINDS.map((k) => k.kind) as [DocumentKind, ...DocumentKind[]]
const projectId = z.uuid().describe('The project id, from list_projects.')

export const listProjectsTool = tool('list_projects')
  .describe('List the sites LoopGTM works on, with their ids.')
  .input(z.object({}))
  .execute(async () => JSON.stringify(await listProjects(getDb())))
  .build()

export const readDocumentTool = tool('read_document')
  .describe(
    'Read one strategy document of a project: product, marketing-strategy, competitors, brand-voice, content-strategy or design-guide. Its citations link the pages they came from.',
  )
  .input(z.object({ projectId, kind: z.enum(KINDS) }))
  .execute(async ({ projectId, kind }) => readDocument(getDb(), projectId, kind))
  .build()

export const searchPagesTool = tool('search_pages')
  .describe(
    "Search the project's crawled pages for words, and get each match's address and a quote.",
  )
  .input(z.object({ projectId, query: z.string().min(2).max(200) }))
  .execute(async ({ projectId, query }) =>
    JSON.stringify(await searchPages(getDb(), projectId, query)),
  )
  .build()

export const latestAuditTool = tool('latest_audit')
  .describe(
    "Read the project's latest SEO audit: each finding with its page and suggested fix, and the PageSpeed scores.",
  )
  .input(z.object({ projectId }))
  .execute(async ({ projectId }) => {
    const audit = await latestAudit(getDb(), projectId)
    if (!audit) return 'There is no audit yet. It can be started with start_task.'
    return JSON.stringify({
      run: audit.run,
      findings: audit.findings.map(({ id, pageUrl, kind, detail, fix }) => ({
        id,
        pageUrl,
        kind,
        detail,
        fix,
      })),
      speed: audit.speed,
    })
  })
  .build()

export const analyticsTool = tool('analytics')
  .describe(
    "Read the project's analytics per week: visits and sign ups by source from Cloudflare and the waiting list, Google clicks, impressions and average position from Search Console, and what each agent published. Visits are sampled estimates; sign ups are exact.",
  )
  .input(z.object({ projectId, weeks: z.number().int().min(1).max(52).optional() }))
  .execute(async ({ projectId, weeks }) =>
    JSON.stringify(await projectAnalytics(projectId, weeks ?? 4)),
  )
  .build()

export const geoTool = tool('geo_visibility')
  .describe(
    'Read GEO tracking: for each prompt, the latest answer of each AI assistant, whether it cited the site or named the brand, the competitors it cited, and the suggested fix.',
  )
  .input(z.object({ projectId }))
  .execute(async ({ projectId }) => {
    const history = await geoHistory(getDb(), projectId)
    if (history.length === 0) return 'No GEO prompts yet. The owner adds them on the GEO screen.'
    return JSON.stringify(
      history.map((p) => {
        const latest = new Map<string, (typeof p.answers)[number]>()
        for (const a of p.answers) if (!latest.has(a.engine)) latest.set(a.engine, a)
        return {
          prompt: p.prompt,
          answers: [...latest.values()].map(
            ({
              id,
              engine,
              askedAt,
              domainCited,
              brandMentioned,
              competitorsCited,
              fix,
              error,
            }) => ({
              id,
              engine,
              askedAt,
              domainCited,
              brandMentioned,
              competitorsCited,
              fix,
              error,
            }),
          ),
        }
      }),
    )
  })
  .build()

export const rankingsTool = tool('rankings')
  .describe(
    "Read the Google position, clicks and impressions per day of the project's tracked keywords, from Search Console.",
  )
  .input(z.object({ projectId }))
  .execute(async ({ projectId }) =>
    JSON.stringify(
      (await rankHistory(getDb(), projectId)).map(({ keyword, days }) => ({ keyword, days })),
    ),
  )
  .build()

export const keywordResearchTool = tool('keyword_research')
  .describe(
    "Research keywords for a topic or a competitor's page: each idea with its average monthly Google searches and competition from the Google Ads Keyword Planner, the project's page that already covers it, how the site does for it in Search Console, and gap=true when people search for it and the site has no page for it. Also lists the searches the site already shows up for. Volumes count the United States for a project in English and Brazil for one in Portuguese.",
  )
  .input(
    z.object({
      projectId,
      keywords: z
        .array(z.string().min(2).max(80))
        .max(10)
        .optional()
        .describe('Words that describe the topic, for example ["ai agent hosting"].'),
      competitorUrl: z.url().optional().describe("A competitor's page to take ideas from."),
    }),
  )
  .execute(async ({ projectId, keywords, competitorUrl }) => {
    try {
      return JSON.stringify(
        await researchKeywords(getDb(), projectId, { keywords, url: competitorUrl }),
      )
    } catch (error) {
      // The owner can fix these three, so the answer says how instead of failing the turn.
      if (
        error instanceof GoogleNotConnectedError ||
        error instanceof GoogleAdsScopeMissingError ||
        error instanceof KeywordPlannerNotConfiguredError
      ) {
        return `Keyword research is not available: ${error.message}`
      }
      throw error
    }
  })
  .build()

const READ_NEWS_ABOUT =
  "Read the week's top news stories on the project's topics, ranked, each with its address and the sources that carry it. The news task refreshes them every morning; start it with start_task when this list is empty or old."

/**
 * read_news for a routine, leaving out the stories it already reported, so a story is reported once
 * and the list still holds ten.
 */
export function readNewsLeavingOut(reported: readonly string[]) {
  const known = new Set(reported)
  return tool('read_news')
    .describe(
      `${READ_NEWS_ABOUT} Stories you already reported are left out; when nothing new is left, say there is nothing new.`,
    )
    .input(z.object({ projectId }))
    .execute(async ({ projectId }) =>
      JSON.stringify(await topNews(getDb(), projectId, new Date(), 10, known)),
    )
    .build()
}

export const readNewsTool = tool('read_news')
  .describe(READ_NEWS_ABOUT)
  .input(z.object({ projectId }))
  .execute(async ({ projectId }) => JSON.stringify(await topNews(getDb(), projectId)))
  .build()

export const searchXTool = tool('search_x')
  .describe(
    "Search what people said on X in the last 7 days, through xAI's x_search. Ask one plain question (for example: what problems vibe coders mention when they deploy). Returns an answer, the links of the posts it is based on, and the cost. Each search costs about US$0.10 and stops at the month cap.",
  )
  .input(z.object({ projectId, question: z.string().min(5).max(500) }))
  .execute(async ({ projectId, question }) => {
    const config = xSearchConfig()
    if (!config) return 'X search is not set up: XAI_API_KEY is missing.'
    const result = await runXSearch(getDb(), { projectId, question, config })
    return JSON.stringify(result)
  })
  .build()

export const pendingCardsTool = tool('pending_cards')
  .describe('List the cards in the approval queue that wait for the owner.')
  .input(z.object({}))
  .execute(async () => JSON.stringify(await pendingCards(getDb())))
  .build()

/** Every task start_task can start; a bot may be limited to some of them. */
export const START_TASKS = [
  'crawl',
  'write-documents',
  'seo-audit',
  'geo',
  'track-ranks',
  'marketing-mix',
  'news',
  'post-metrics',
  'github-metrics',
  'x-posts',
  'linkedin-posts',
  'reddit-replies',
  'find-creators',
  'brand',
] as const

export type StartTask = (typeof START_TASKS)[number]

/** The tasks the chat can start. Each one is a job, so it runs after the answer and survives a restart. */
export const startTaskTool = tool('start_task')
  .describe(
    "Start an agent's task: crawl a project's site again, audit its SEO and speed, ask the AI assistants its GEO prompts, read the Google position of its tracked keywords, record its weekly marketing history and refit its marketing mix model, read the news on its topics from its feeds, Hacker News and Reddit, read the metrics of the recent X posts now, read the stars, visits, clones and referring sites of its followed GitHub repositories now, write its strategy documents (all six, or the kinds named), write new X or LinkedIn posts from the content strategy, draft replies to recent Reddit threads on its topics, or find creators on X and LinkedIn who reach its personas, or generate its brand kit from its site (active at once when it has none, otherwise proposed); posts and replies go to the approval queue.",
  )
  .input(
    z.object({
      projectId,
      task: z.enum(START_TASKS),
      kinds: z.array(z.enum(KINDS)).min(1).optional(),
    }),
  )
  .execute(async ({ projectId, task, kinds }) => {
    const { jobId } =
      task === 'crawl'
        ? await jobBackend().enqueue({ name: 'crawl-site', input: { projectId } })
        : task === 'seo-audit'
          ? await jobBackend().enqueue({ name: 'audit-site', input: { projectId } })
          : task === 'geo'
            ? await jobBackend().enqueue({ name: 'geo-run', input: { projectId } })
            : task === 'track-ranks'
              ? await jobBackend().enqueue({ name: 'track-ranks', input: { projectId } })
              : task === 'marketing-mix'
                ? await jobBackend().enqueue({ name: 'fit-marketing-mix', input: { projectId } })
                : task === 'news'
                  ? await jobBackend().enqueue({ name: 'read-news', input: { projectId } })
                  : task === 'post-metrics'
                    ? await jobBackend().enqueue({
                        name: 'read-metrics',
                        input: { day: new Date().toISOString().slice(0, 10) },
                      })
                    : task === 'github-metrics'
                      ? await jobBackend().enqueue({
                          name: 'read-github',
                          input: { day: new Date().toISOString().slice(0, 10) },
                        })
                      : task === 'find-creators'
                        ? await jobBackend().enqueue({
                            name: 'find-creators',
                            input: { projectId },
                          })
                        : task === 'reddit-replies'
                          ? await jobBackend().enqueue({
                              name: 'reddit-replies',
                              input: { projectId },
                            })
                          : task === 'brand'
                            ? await jobBackend().enqueue({
                                name: 'generate-brand',
                                input: { projectId },
                              })
                            : task === 'x-posts' || task === 'linkedin-posts'
                              ? await jobBackend().enqueue({
                                  name: 'draft-social',
                                  input: {
                                    projectId,
                                    channel: task === 'x-posts' ? 'x' : 'linkedin',
                                  },
                                })
                              : await jobBackend().enqueue({
                                  name: 'write-documents',
                                  input: { projectId, kinds },
                                })
    return `Started ${task} (job ${jobId}). It runs in the background; the result shows in the panel.`
  })
  .build()

export const writeArticleTool = tool('write_article')
  .describe(
    'Write a blog article on a topic, in English and Brazilian Portuguese, with sources and a cover. It lands in the approval queue; nothing is published until the owner approves it.',
  )
  .input(
    z.object({
      projectId,
      topic: z.string().min(5).max(500),
      plan: z.string().max(1000).optional(),
    }),
  )
  .execute(async ({ projectId, topic, plan }) => {
    const row = await queueArticle(getDb(), { projectId, topic, plan }, async (articleId) => {
      await jobBackend().enqueue({ name: 'write-article', input: { articleId } })
    })
    return `Writing the article (id ${row.id}). It takes a few minutes and then waits in the approval queue.`
  })
  .build()

export const fixTool = tool('fix_with_pull_request')
  .describe(
    "Ask the coding agent to fix one audit finding or one GEO gap on the site's repository. It opens a pull request for the owner to review and merge; nothing reaches the site before that. The id is a finding's id from latest_audit or an answer's id from geo_visibility.",
  )
  .input(z.object({ source: z.enum(['audit', 'geo']), sourceId: z.uuid() }))
  .execute(async ({ source, sourceId }) => {
    try {
      const row = await queueCodeFix(getDb(), { source, sourceId }, async (fixId) => {
        await jobBackend().enqueue({ name: 'code-fix', input: { fixId } })
      })
      return `The coding agent is on it (fix ${row.id}). The pull request shows on the SEO page when it is open.`
    } catch (error) {
      if (error instanceof CodeFixError) return error.message
      throw error
    }
  })
  .build()

export const makeVideoTool = tool('make_video')
  .describe(
    "Make a short video for TikTok and Instagram Reels from screenshots of the project's own site: the video agent writes the script and renders it in 9:16, 1:1 and 16:9. It takes a few minutes; the files show on the Videos page, ready to download. Nothing is posted.",
  )
  .input(z.object({ projectId, topic: z.string().min(3).max(300).optional() }))
  .execute(async ({ projectId, topic }) => {
    const row = await queueVideo(getDb(), { projectId, topic }, async (videoId) => {
      await jobBackend().enqueue({ name: 'make-video', input: { videoId } })
    })
    return `Making the video (id ${row.id}). It takes a few minutes and then shows on the Videos page.`
  })
  .build()

export const CMO_TOOLS = [
  listProjectsTool,
  readDocumentTool,
  searchPagesTool,
  latestAuditTool,
  analyticsTool,
  geoTool,
  rankingsTool,
  keywordResearchTool,
  readNewsTool,
  searchXTool,
  pendingCardsTool,
  startTaskTool,
  writeArticleTool,
  makeVideoTool,
  fixTool,
  ...brandChatTools(),
]
