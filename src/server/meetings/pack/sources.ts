import { and, desc, eq, gte, notInArray } from 'drizzle-orm'

import type { MetricResult } from '../../../shared/analysis'
import { NOT_PUBLISHED_CHANNELS } from '../../../shared/meetings'
import type { OverviewView } from '../../../shared/panel'
import {
  MetricUnavailableError,
  runMetric,
  type AnalysisSources,
  type MetricQuery,
} from '../../analysis/catalog'
import { projectSources } from '../../analysis/sources'
import { getDb, type Database } from '../../db'
import { documents, drafts, geoAnswers, geoPrompts, projects } from '../../db/schema'
import { domainOf } from '../../geo/analyze'
import { readProfile } from '../../geo/store'
import { topNews } from '../../news/store'
import type { DocumentKind } from '../../strategy/kinds'
import { buildOverview } from '../../overview/build'
import { overviewDeps } from '../../overview/deps'
import { readCardCounts } from '../../overview/read'
import { calendarItems } from '../../queue/store'
import { competitorsResult, type CompetitorsSnapshot } from './competitors'
import { newsResult, type NewsStory } from './news'
import { overviewResult } from './overview'
import { QUEUE_DAYS_AHEAD, queueResult, type QueueSnapshot } from './queue'

/**
 * How one result of a pack is read, and read again later to follow a target: a catalog metric, or
 * one of the results the meeting builds itself from the overview, the queue, the news radar or the
 * GEO answers about the competitors. News `aboutCompetitors` keeps the stories that name one.
 */
export type PackOrigin =
  | { kind: 'metric'; query: MetricQuery }
  | { kind: 'overview' }
  | { kind: 'queue' }
  | { kind: 'news'; aboutCompetitors?: boolean }
  | { kind: 'competitors' }

/** A published item of the queue, measured or not. */
export type PublishedItem = { draftId: string; channel: string; body: string; publishedAt: Date }

/** A strategy document as the database holds it. */
export type StoredDocument = { state: string; content: string; error: string | null }

/** Where a pack reads one project's numbers. Production reads Postgres and the APIs. */
export type PackDeps = {
  /** `YYYY-MM-DD`, UTC. */
  today: () => string
  metrics: AnalysisSources
  overview: () => Promise<OverviewView>
  queue: () => Promise<QueueSnapshot>
  /** The week's stories on the project's topics, most relevant first. */
  news: () => Promise<NewsStory[]>
  competitors: () => Promise<CompetitorsSnapshot>
  /** What went out in the last `days`, every channel; brand and meeting cards left out. */
  publishedItems: (days: number) => Promise<PublishedItem[]>
  /** One strategy document, or null when it was never written. */
  document: (kind: DocumentKind) => Promise<StoredDocument | null>
}

/** The name a source goes by in `pack_missing` and in an agenda's `maxAgeDays`. */
export function sourceName(origin: PackOrigin): string {
  return origin.kind === 'metric' ? origin.query.metric : origin.kind
}

/** Reads one result of a pack. Throws `MetricUnavailableError` when its data is not there. */
export async function rebuild(origin: PackOrigin, deps: PackDeps): Promise<MetricResult> {
  switch (origin.kind) {
    case 'metric':
      return runMetric(deps.metrics, origin.query)
    case 'overview':
      return overviewResult(await deps.overview())
    case 'queue':
      return queueResult(await deps.queue())
    case 'news': {
      const naming = origin.aboutCompetitors
        ? (await deps.competitors()).competitors.map((c) => c.name)
        : undefined
      if (naming?.length === 0) {
        throw new MetricUnavailableError('The GEO profile names no competitor.')
      }
      return newsResult(await deps.news(), { today: deps.today(), ...(naming ? { naming } : {}) })
    }
    case 'competitors':
      return competitorsResult(await deps.competitors())
  }
}

const DAY_MS = 86_400_000

/** Where a pack reads one project's numbers in production. */
export function packDeps(projectId: string): PackDeps {
  const today = () => new Date().toISOString().slice(0, 10)
  return {
    today,
    metrics: projectSources(projectId),
    overview: () => buildOverview(projectId, overviewDeps()),
    queue: async () => {
      const db = getDb()
      const now = new Date()
      const [counts, scheduled] = await Promise.all([
        readCardCounts(db, projectId),
        calendarItems(db, now, new Date(now.getTime() + QUEUE_DAYS_AHEAD * DAY_MS)),
      ])
      return {
        today: today(),
        ...counts,
        scheduled: scheduled.filter(
          (item) => item.projectId === projectId && item.status !== 'published',
        ),
      }
    },
    news: () => projectNews(getDb(), projectId),
    competitors: () => projectCompetitors(getDb(), projectId),
    publishedItems: (days) => publishedItems(getDb(), projectId, days),
    document: async (kind) => {
      const [row] = await getDb()
        .select({ state: documents.state, content: documents.content, error: documents.error })
        .from(documents)
        .where(and(eq(documents.projectId, projectId), eq(documents.kind, kind)))
      return row ?? null
    },
  }
}

/** Every GEO answer of the project, newest first, with the competitors it cited and named. */
async function geoAnswersOf(db: Database, projectId: string) {
  return db
    .select({
      prompt: geoPrompts.prompt,
      engine: geoAnswers.engine,
      askedAt: geoAnswers.askedAt,
      domainCited: geoAnswers.domainCited,
      brandMentioned: geoAnswers.brandMentioned,
      competitorsCited: geoAnswers.competitorsCited,
      competitorsMentioned: geoAnswers.competitorsMentioned,
      error: geoAnswers.error,
    })
    .from(geoAnswers)
    .innerJoin(geoPrompts, eq(geoPrompts.id, geoAnswers.promptId))
    .where(eq(geoPrompts.projectId, projectId))
    .orderBy(desc(geoAnswers.askedAt))
}

/** The items a project published in the last `days`, newest first. */
export async function publishedItems(
  db: Database,
  projectId: string,
  days: number,
  now = new Date(),
): Promise<PublishedItem[]> {
  const rows = await db
    .select({
      draftId: drafts.id,
      channel: drafts.channel,
      body: drafts.body,
      publishedAt: drafts.publishedAt,
    })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, projectId),
        eq(drafts.status, 'published'),
        notInArray(drafts.channel, [...NOT_PUBLISHED_CHANNELS]),
        gte(drafts.publishedAt, new Date(now.getTime() - days * DAY_MS)),
      ),
    )
    .orderBy(desc(drafts.publishedAt))
  return rows.flatMap((r) => (r.publishedAt ? [{ ...r, publishedAt: r.publishedAt }] : []))
}

/**
 * The week's stories of a project. The radar ranks them by the content strategy's topics, so
 * without that document there is no ranking and the news is missing, with how to write it.
 */
export async function projectNews(db: Database, projectId: string): Promise<NewsStory[]> {
  const [strategy] = await db
    .select({ state: documents.state })
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, 'content-strategy')))
  if (strategy?.state !== 'ready') {
    throw new MetricUnavailableError(
      'The news radar ranks stories by the content strategy, which is not written yet: start_task write-documents content-strategy.',
    )
  }
  return topNews(db, projectId)
}

/** The site, its competitors as the GEO profile names them, and every GEO answer read. */
export async function projectCompetitors(
  db: Database,
  projectId: string,
): Promise<CompetitorsSnapshot> {
  const [project, profile, answers] = await Promise.all([
    db.select({ siteUrl: projects.siteUrl }).from(projects).where(eq(projects.id, projectId)),
    readProfile(db, projectId),
    geoAnswersOf(db, projectId),
  ])
  return {
    site: domainOf(project[0]?.siteUrl ?? ''),
    competitors: profile?.competitors ?? [],
    answers,
  }
}
