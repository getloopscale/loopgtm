import { z } from 'zod'

/**
 * "Run the week": one press runs the agents of the team one after the other, from the site crawl to the
 * blog article, and ends with what the week produced. The server and the panel share this contract.
 */

/**
 * The agents a week runs, in order. Each key is an agent of `server/automations/agents.ts`, except
 * the last: the meeting, which queues a weekly-diagnosis meeting once the fresh crawl, GEO and
 * audit are in. The strategy reads the crawled pages, and the news, GEO questions and posts read
 * the strategy.
 */
export const WEEK_STEP_KEYS = [
  'crawler',
  'strategy',
  'news',
  'seo-audit',
  'geo',
  'x',
  'linkedin',
  'writer',
  'meeting',
] as const

export type WeekStepKey = (typeof WEEK_STEP_KEYS)[number]

/** The preset bot shown doing each step: the one whose stage the agent's work belongs to. */
export const WEEK_STEP_BOT: Record<WeekStepKey, string> = {
  news: 'scout',
  crawler: 'atlas',
  strategy: 'compass',
  'seo-audit': 'atlas',
  geo: 'atlas',
  x: 'quill',
  linkedin: 'quill',
  writer: 'quill',
  meeting: 'gauge',
}

/** The label of a step that is no automation agent, which names its own. */
export const WEEK_STEP_LABELS: Partial<Record<WeekStepKey, string>> = {
  meeting: 'Weekly diagnosis meeting',
}

export const weekRunStateSchema = z.enum(['queued', 'running', 'done', 'failed'])
export const weekStepStateSchema = z.enum(['waiting', 'running', 'done', 'failed'])

export const weekStepSchema = z.object({
  key: z.enum(WEEK_STEP_KEYS),
  /** The handle of the preset bot shown doing the step. */
  bot: z.string(),
  label: z.string(),
  state: weekStepStateSchema,
  /** The agent's own sentence about what it did. */
  result: z.string().nullable(),
  error: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
})

/** What the week produced, read from the stores after the last step. Null where nothing is known. */
export const weekSummarySchema = z.object({
  /** Cards written during the run that still wait in the approval queue. */
  cardsWaiting: z.number().int(),
  /** Strategy documents of the project that are ready. */
  documentsReady: z.number().int(),
  /** Findings of the latest finished SEO audit; null when no audit finished. */
  seoFindings: z.number().int().nullable(),
  /** The latest answer of each AI assistant to each question: how many cited the site. */
  geo: z.object({ cited: z.number().int(), asked: z.number().int() }).nullable(),
})

export const weekRunSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  state: weekRunStateSchema,
  /** Why the run itself stopped, besides the errors of its steps. */
  error: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  steps: z.array(weekStepSchema),
  summary: weekSummarySchema.nullable(),
})

export type WeekRunState = z.infer<typeof weekRunStateSchema>
export type WeekStepState = z.infer<typeof weekStepStateSchema>
export type WeekStep = z.infer<typeof weekStepSchema>
export type WeekSummary = z.infer<typeof weekSummarySchema>
export type WeekRun = z.infer<typeof weekRunSchema>

/** A run that holds the project: a second press waits until it ends. */
export const isWeekActive = (state: WeekRunState) => state === 'queued' || state === 'running'
