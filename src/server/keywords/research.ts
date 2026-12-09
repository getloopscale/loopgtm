/**
 * Keyword research for a project (module 7): ideas with monthly volume from the Google Ads Keyword
 * Planner, the searches the site already shows up for in Search Console, and the gaps against the
 * crawled pages. Nothing is stored: the answer is read fresh each time it is asked for.
 */
import { and, eq, gte, lt } from 'drizzle-orm'

import type { Database } from '../db'
import { pages, projects } from '../db/schema'
import {
  keywordIdeas,
  keywordPlannerConfig,
  type KeywordIdea,
  type KeywordSeed,
} from '../google/keyword-planner'
import { googleAccessToken } from '../google/oauth'
import { searchConsoleQueries, searchConsoleSite, type SearchQuery } from '../google/search-console'

import { markGaps, type KeywordRow } from './gaps'

/** Search Console revises its last days, so the period ends three days back and covers 28 days. */
const LAG_DAYS = 3
const PERIOD_DAYS = 28
/** The current searches listed next to the ideas: the ones with most impressions. */
const CURRENT_QUERIES = 25

export class KeywordPlannerNotConfiguredError extends Error {
  override readonly name = 'KeywordPlannerNotConfiguredError'
  constructor(missing: string[]) {
    super(`The Keyword Planner is not configured: ${missing.join(', ')} missing`)
  }
}

export type KeywordSources = {
  ideas: (language: string, seed: KeywordSeed) => Promise<KeywordIdea[]>
  /** The site's current searches, or 'no_property' when no verified property covers the site. */
  queries: (siteUrl: string) => Promise<SearchQuery[] | 'no_property'>
}

export type KeywordResearch = {
  siteUrl: string
  language: string
  keywords: KeywordRow[]
  gaps: number
  searchConsole: 'ok' | 'no_property'
  currentQueries: SearchQuery[]
}

const day = (now: Date, back: number) =>
  new Date(now.getTime() - back * 86_400_000).toISOString().slice(0, 10)

/** The real sources: the owner's Google sign in, for both the Ads API and Search Console. */
export function googleKeywordSources(
  env: NodeJS.ProcessEnv = process.env,
  now = () => new Date(),
): KeywordSources {
  return {
    async ideas(language, seed) {
      const found = keywordPlannerConfig(env)
      if ('missing' in found) throw new KeywordPlannerNotConfiguredError(found.missing)
      const token = await googleAccessToken({ env })
      return keywordIdeas({ token, config: found.config, language, seed })
    },
    async queries(siteUrl) {
      const token = await googleAccessToken({ env })
      const site = await searchConsoleSite(token, siteUrl)
      if (!site) return 'no_property'
      const today = now()
      return searchConsoleQueries({
        token,
        site,
        from: day(today, LAG_DAYS + PERIOD_DAYS - 1),
        to: day(today, LAG_DAYS),
      })
    },
  }
}

export async function researchKeywords(
  db: Database,
  projectId: string,
  seed: KeywordSeed,
  sources: KeywordSources = googleKeywordSources(),
): Promise<KeywordResearch> {
  const [project] = await db
    .select({ siteUrl: projects.siteUrl, language: projects.language })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) throw new Error(`project ${projectId} does not exist`)
  const [ideas, queries, crawled] = await Promise.all([
    sources.ideas(project.language, seed),
    sources.queries(project.siteUrl),
    db
      .select({
        url: pages.url,
        title: pages.title,
        description: pages.description,
        headings: pages.headings,
      })
      .from(pages)
      .where(and(eq(pages.projectId, projectId), gte(pages.status, 200), lt(pages.status, 300))),
  ])
  const current = queries === 'no_property' ? [] : queries
  const keywords = markGaps(ideas, current, crawled)
  return {
    siteUrl: project.siteUrl,
    language: project.language,
    keywords,
    gaps: keywords.filter((k) => k.gap).length,
    searchConsole: queries === 'no_property' ? 'no_property' : 'ok',
    currentQueries: current.slice(0, CURRENT_QUERIES),
  }
}
