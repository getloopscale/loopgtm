/** Google Search Console: which property covers a site, and its clicks and impressions per day. */
import type { AnalyticsView, SearchWeekView } from '../../shared/panel'
import { weekStart } from '../analytics/cloudflare'

import { googleAccessToken, googleConfig, GoogleNotConnectedError } from './oauth'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const SITES = 'https://www.googleapis.com/webmasters/v3/sites'

export type SearchDay = { day: string; clicks: number; impressions: number; position: number }

async function call<T>(
  url: string,
  token: string,
  fetch: Fetch,
  body?: unknown,
  method: 'GET' | 'POST' | 'PUT' = body ? 'POST' : 'GET',
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const answer = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } }
  if (!res.ok) {
    throw new Error(
      `Search Console ${method === 'GET' || method === 'POST' ? 'query' : 'update'} failed (${res.status}): ${answer.error?.message ?? res.statusText}`,
    )
  }
  return answer
}

/**
 * The verified property for a site: its exact URL prefix property if there is one, otherwise the
 * domain property, with or without `www.`. Null when the account sees none.
 */
export async function searchConsoleSite(
  token: string,
  siteUrl: string,
  fetch: Fetch = globalThis.fetch,
): Promise<string | null> {
  const { siteEntry = [] } = await call<{
    siteEntry?: { siteUrl: string; permissionLevel: string }[]
  }>(SITES, token, fetch)
  const verified = new Set(
    siteEntry.filter((s) => s.permissionLevel !== 'siteUnverifiedUser').map((s) => s.siteUrl),
  )
  const url = new URL(siteUrl)
  const host = url.hostname
  const candidates = [
    url.href,
    `${url.origin}/`,
    `sc-domain:${host}`,
    `sc-domain:${host.replace(/^www\./, '')}`,
  ]
  return candidates.find((c) => verified.has(c)) ?? null
}

type DaysQuery = { token: string; site: string; from: string; to: string; fetch?: Fetch }

async function queryDays(opts: DaysQuery, filter?: { query: string }): Promise<SearchDay[]> {
  const { rows = [] } = await call<{
    rows?: { keys: string[]; clicks: number; impressions: number; position: number }[]
  }>(
    `${SITES}/${encodeURIComponent(opts.site)}/searchAnalytics/query`,
    opts.token,
    opts.fetch ?? globalThis.fetch,
    {
      startDate: opts.from,
      endDate: opts.to,
      dimensions: ['date'],
      ...(filter
        ? {
            dimensionFilterGroups: [
              { filters: [{ dimension: 'query', operator: 'equals', expression: filter.query }] },
            ],
          }
        : {}),
      rowLimit: 1000,
    },
  )
  return rows.map((r) => ({
    day: r.keys[0]!,
    clicks: r.clicks,
    impressions: r.impressions,
    position: r.position,
  }))
}

/** Clicks, impressions and average position per day, from `from` to `to` inclusive. */
export function searchConsoleDays(opts: DaysQuery): Promise<SearchDay[]> {
  return queryDays(opts)
}

/** The same numbers for one search query typed exactly as given: its Google position per day. */
export function searchConsoleQueryDays(opts: DaysQuery & { query: string }): Promise<SearchDay[]> {
  return queryDays(opts, { query: opts.query })
}

export type SearchQuery = { query: string; clicks: number; impressions: number; position: number }

/** The searches the site already shows up for, most impressions first, up to `limit` of them. */
export async function searchConsoleQueries(
  opts: DaysQuery & { limit?: number },
): Promise<SearchQuery[]> {
  const { rows = [] } = await call<{
    rows?: { keys: string[]; clicks: number; impressions: number; position: number }[]
  }>(
    `${SITES}/${encodeURIComponent(opts.site)}/searchAnalytics/query`,
    opts.token,
    opts.fetch ?? globalThis.fetch,
    {
      startDate: opts.from,
      endDate: opts.to,
      dimensions: ['query'],
      rowLimit: opts.limit ?? 250,
    },
  )
  return rows
    .map((r) => ({
      query: r.keys[0]!,
      clicks: r.clicks,
      impressions: r.impressions,
      position: Math.round(r.position * 10) / 10,
    }))
    .sort((a, b) => b.impressions - a.impressions)
}

/** Days added up per week, oldest first; the position is the average weighted by impressions. */
export function searchConsoleWeeks(days: SearchDay[]): SearchWeekView[] {
  const weeks = new Map<string, { clicks: number; impressions: number; weighted: number }>()
  for (const d of days) {
    const key = weekStart(d.day)
    const w = weeks.get(key) ?? { clicks: 0, impressions: 0, weighted: 0 }
    w.clicks += d.clicks
    w.impressions += d.impressions
    w.weighted += d.position * d.impressions
    weeks.set(key, w)
  }
  return [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, w]) => ({
      week,
      clicks: w.clicks,
      impressions: w.impressions,
      position: w.impressions > 0 ? Math.round((w.weighted / w.impressions) * 10) / 10 : null,
    }))
}

type SearchConsoleState = AnalyticsView['searchConsole']

/** Search Console's days for a site, or the reason it has none: what the overview charts per day. */
export type SearchConsoleDayState =
  { state: 'ok'; site: string; days: SearchDay[] } | Exclude<SearchConsoleState, { state: 'ok' }>

/** Clicks, impressions and position per day for a site, with the reason when there is no data. */
export async function searchConsoleDayState(opts: {
  siteUrl: string
  from: string
  to: string
  env?: NodeJS.ProcessEnv
  token?: () => Promise<string>
  fetch?: Fetch
}): Promise<SearchConsoleDayState> {
  const found = googleConfig(opts.env ?? process.env)
  if ('missing' in found) return { state: 'not_configured', missing: found.missing }
  try {
    const token = await (opts.token ?? (() => googleAccessToken({ env: opts.env })))()
    const site = await searchConsoleSite(token, opts.siteUrl, opts.fetch)
    if (!site) return { state: 'no_property' }
    const days = await searchConsoleDays({
      token,
      site,
      from: opts.from,
      to: opts.to,
      fetch: opts.fetch,
    })
    return { state: 'ok', site, days }
  } catch (error) {
    if (error instanceof GoogleNotConnectedError) return { state: 'not_connected' }
    const message = error instanceof Error ? error.message : String(error)
    console.error(
      JSON.stringify({ level: 'error', msg: 'analytics.search_console', error: message }),
    )
    return { state: 'failed', error: message }
  }
}

/** The Search Console part of the analytics page, with the reason when there is no data. */
export async function searchConsoleState(
  opts: Parameters<typeof searchConsoleDayState>[0],
): Promise<SearchConsoleState> {
  const found = await searchConsoleDayState(opts)
  return found.state === 'ok'
    ? { state: 'ok', site: found.site, weeks: searchConsoleWeeks(found.days) }
    : found
}

/**
 * Tells Google the site's sitemap changed, through the Search Console API. Google calls a sitemap
 * "merely a hint", so this asks for a crawl and promises none. Needs the full `webmasters` scope.
 */
export async function submitSitemap(
  token: string,
  site: string,
  sitemapUrl: string,
  fetch: Fetch = globalThis.fetch,
): Promise<void> {
  await call(
    `${SITES}/${encodeURIComponent(site)}/sitemaps/${encodeURIComponent(sitemapUrl)}`,
    token,
    fetch,
    undefined,
    'PUT',
  )
}

const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect'

/** Whether Google has a page in its index: `PASS` when it does, and Google's words for its state. */
export type IndexVerdict = { url: string; indexed: boolean; verdict: string; coverage: string }

/** Asks the URL Inspection API whether Google indexed `url`, a page of the property `site`. */
export async function inspectUrl(
  token: string,
  site: string,
  url: string,
  fetch: Fetch = globalThis.fetch,
): Promise<IndexVerdict> {
  const answer = await call<{
    inspectionResult?: { indexStatusResult?: { verdict?: string; coverageState?: string } }
  }>(INSPECT, token, fetch, { inspectionUrl: url, siteUrl: site, languageCode: 'en-US' })
  const status = answer.inspectionResult?.indexStatusResult
  const verdict = status?.verdict ?? 'VERDICT_UNSPECIFIED'
  return { url, indexed: verdict === 'PASS', verdict, coverage: status?.coverageState ?? 'unknown' }
}
