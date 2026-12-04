import { and, asc, eq, inArray, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { keywordPositions, projects, trackedKeywords } from '../db/schema'
import { googleAccessToken } from '../google/oauth'
import { searchConsoleQueryDays, searchConsoleSite, type SearchDay } from '../google/search-console'

/** Search Console data arrives about two days late, so each run reads back this many days. */
const DAYS_BACK = 10

export type KeywordHistory = { id: string; keyword: string; days: SearchDay[] }

/** The positions of one keyword per day; the default reads Search Console. */
export type PositionsFor = (keyword: string) => Promise<SearchDay[]>

const normalize = (k: string) => k.trim().replace(/\s+/g, ' ').toLowerCase()

/** Adds keywords to track, once each, ignoring case and spacing. */
export async function addKeywords(db: Database, projectId: string, keywords: string[]) {
  const unique = [...new Set(keywords.map(normalize).filter(Boolean))]
  if (unique.length === 0) return []
  return db
    .insert(trackedKeywords)
    .values(unique.map((keyword) => ({ projectId, keyword })))
    .onConflictDoNothing()
    .returning()
}

/** Stops tracking a keyword and deletes its history. */
export async function removeKeyword(db: Database, projectId: string, keywordId: string) {
  const [row] = await db
    .delete(trackedKeywords)
    .where(and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.id, keywordId)))
    .returning()
  return row ?? null
}

/** Every tracked keyword of a project with its positions per day, oldest day first. */
export async function rankHistory(db: Database, projectId: string): Promise<KeywordHistory[]> {
  const keywords = await db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId))
    .orderBy(asc(trackedKeywords.keyword))
  if (keywords.length === 0) return []
  const rows = await db
    .select()
    .from(keywordPositions)
    .where(
      inArray(
        keywordPositions.keywordId,
        keywords.map((k) => k.id),
      ),
    )
    .orderBy(asc(keywordPositions.day))
  return keywords.map((k) => ({
    id: k.id,
    keyword: k.keyword,
    days: rows
      .filter((r) => r.keywordId === k.id)
      .map(({ day, clicks, impressions, position }) => ({ day, clicks, impressions, position })),
  }))
}

/** Reads each keyword's Google position from the project's Search Console property. */
export async function searchConsolePositions(siteUrl: string, now = new Date()) {
  const token = await googleAccessToken()
  const site = await searchConsoleSite(token, siteUrl)
  if (!site) throw new Error(`No verified Search Console property covers ${siteUrl}`)
  const day = (offset: number) =>
    new Date(now.getTime() - offset * 86_400_000).toISOString().slice(0, 10)
  return (keyword: string) =>
    searchConsoleQueryDays({ token, site, query: keyword, from: day(DAYS_BACK), to: day(0) })
}

/**
 * Records the latest Google positions of every tracked keyword. A day already recorded is
 * overwritten, because Search Console revises its last days.
 */
export async function trackRanks(
  db: Database,
  projectId: string,
  deps: { positions?: PositionsFor } = {},
): Promise<string> {
  const keywords = await db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId))
  if (keywords.length === 0) return 'No keywords are tracked yet.'
  let positions = deps.positions
  if (!positions) {
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
    if (!project) throw new Error(`Project ${projectId} does not exist`)
    positions = await searchConsolePositions(project.siteUrl)
  }
  let withData = 0
  let recorded = 0
  for (const k of keywords) {
    // A day without impressions has no position; Search Console still answers it, with a 0.
    const days = (await positions(k.keyword)).filter((d) => d.impressions > 0)
    if (days.length > 0) withData += 1
    for (const d of days) {
      await db
        .insert(keywordPositions)
        .values({ keywordId: k.id, ...d, source: 'search-console' })
        .onConflictDoUpdate({
          target: [keywordPositions.keywordId, keywordPositions.day],
          set: {
            position: d.position,
            clicks: d.clicks,
            impressions: d.impressions,
            recordedAt: sql`now()`,
          },
        })
      recorded += 1
    }
  }
  return `Tracked ${keywords.length} keywords: ${withData} with Google impressions, ${recorded} days recorded.`
}
