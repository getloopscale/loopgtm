/**
 * Visits from Cloudflare Web Analytics and sign ups from the waiting list (D1), for the analytics
 * page (module 20). The token and account are the instance's; the site is each project's own:
 * visits are filtered by the project's host, and the sign up database is set per project. The D1 query reads counts per day and source only: no address or note ever
 * leaves the database, because the waiting list promises the address is not shared.
 */

import type { AnalyticsWeekView, ShortLinkWeekView } from '../../shared/panel'

const API = 'https://api.cloudflare.com/client/v4'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export type CloudflareConfig = {
  token: string
  accountId: string
}

export type DayVisits = { day: string; pageViews: number; visits: number }
export type DaySignups = { day: string; source: string; signups: number }
export type DayClicks = {
  day: string
  channel: string
  page: string
  piece: string
  clicks: number
}
export type WeekReport = AnalyticsWeekView

const VARIABLES = {
  token: 'CLOUDFLARE_API_TOKEN',
  accountId: 'CLOUDFLARE_ACCOUNT_ID',
} as const

/**
 * Variables of LoopGTM 0.5 and earlier that tied every project to one site. They are ignored now:
 * visits follow the project's host, and the sign up database is set on the project's Setup page.
 */
export const IGNORED_VARIABLES = [
  'CLOUDFLARE_WEB_ANALYTICS_SITE_TAG',
  'CLOUDFLARE_WAITLIST_DATABASE_ID',
] as const

/** The instance's Cloudflare credential, or the names of the variables that are missing. */
export function cloudflareConfig(
  env: NodeJS.ProcessEnv = process.env,
): { config: CloudflareConfig } | { missing: string[] } {
  const missing = Object.values(VARIABLES).filter((name) => !env[name])
  if (missing.length) return { missing }
  return {
    config: {
      token: env[VARIABLES.token]!,
      accountId: env[VARIABLES.accountId]!,
    },
  }
}

/**
 * The hosts whose page loads count for a project: the host of its site address and the same host
 * with or without `www.`, since a site usually answers on both and Web Analytics records each apart.
 */
export function siteHosts(siteUrl: string): string[] {
  const host = new URL(siteUrl).hostname
  return [host, host.startsWith('www.') ? host.slice(4) : `www.${host}`]
}

/**
 * Web Analytics keeps 26 weeks and 2 days of visits and refuses a request for anything older, so
 * LoopGTM asks for 26 weeks at most.
 */
const VISITS_KEPT_DAYS = 182

/**
 * The first Monday whose whole week Cloudflare still keeps on `today`. Weeks before it have no
 * visits to show: they are unknown, not zero.
 */
export function visitsKeptFrom(today: string): string {
  const oldest = new Date(Date.parse(`${today}T00:00:00Z`) - VISITS_KEPT_DAYS * 86_400_000)
  const day = oldest.toISOString().slice(0, 10)
  const monday = weekStart(day)
  if (monday === day) return day
  return new Date(Date.parse(`${monday}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)
}

/** The Monday of the week a `YYYY-MM-DD` day is in. */
export function weekStart(day: string): string {
  const date = new Date(`${day}T00:00:00Z`)
  const sinceMonday = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - sinceMonday)
  return date.toISOString().slice(0, 10)
}

/** Page loads of people: `bot: 0` leaves out the ones Cloudflare marks as automated (#342). */
const VISITS_QUERY = `query ($account: String!, $hosts: [string!], $from: Date!, $to: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 1000
        filter: { requestHost_in: $hosts, date_geq: $from, date_leq: $to, bot: 0 }
      ) {
        count
        sum { visits }
        dimensions { date }
      }
    }
  }
}`

/**
 * Web Analytics refuses a range wider than 13 weeks and 2 days (93 days), so a longer one is asked
 * for in consecutive windows of this many days.
 */
const VISITS_WINDOW_DAYS = 91

/** Consecutive `YYYY-MM-DD` windows of at most `days` days that cover `from` to `to` inclusive. */
function windowsOf(from: string, to: string, days: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  const first = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(first) || Number.isNaN(end)) {
    throw new Error(`Visits range is not two YYYY-MM-DD days: ${from}..${to}`)
  }
  for (let start = first; start <= end; start += days * 86_400_000) {
    const last = Math.min(start + (days - 1) * 86_400_000, end)
    out.push({
      from: new Date(start).toISOString().slice(0, 10),
      to: new Date(last).toISOString().slice(0, 10),
    })
  }
  return out
}

/** Page views and visits per day, from `from` to `to` inclusive, however wide the range. */
export async function fetchVisits(opts: {
  token: string
  accountId: string
  hosts: string[]
  from: string
  to: string
  fetch?: Fetch
}): Promise<DayVisits[]> {
  const rows: DayVisits[] = []
  for (const window of windowsOf(opts.from, opts.to, VISITS_WINDOW_DAYS)) {
    rows.push(...(await fetchVisitsWindow({ ...opts, ...window })))
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day))
}

/** One request to Web Analytics, for a range Cloudflare accepts. */
async function fetchVisitsWindow(opts: {
  token: string
  accountId: string
  hosts: string[]
  from: string
  to: string
  fetch?: Fetch
}): Promise<DayVisits[]> {
  const fetch = opts.fetch ?? globalThis.fetch
  const res = await fetch(`${API}/graphql`, {
    method: 'POST',
    headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      query: VISITS_QUERY,
      variables: { account: opts.accountId, hosts: opts.hosts, from: opts.from, to: opts.to },
    }),
  })
  const body = (await res.json().catch(() => ({}))) as {
    data?: {
      viewer?: {
        accounts?: {
          rumPageloadEventsAdaptiveGroups?: {
            count: number
            sum: { visits: number }
            dimensions: { date: string }
          }[]
        }[]
      }
    } | null
    errors?: { message: string }[] | null
  }
  const groups = body.data?.viewer?.accounts?.[0]?.rumPageloadEventsAdaptiveGroups
  if (!res.ok || body.errors?.length || !groups) {
    const reason = body.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`
    throw new Error(`Cloudflare Web Analytics query failed: ${reason}`)
  }
  return groups
    .map((g) => ({ day: g.dimensions.date, pageViews: g.count, visits: g.sum.visits }))
    .sort((a, b) => a.day.localeCompare(b.day))
}

const SIGNUPS_SQL = `SELECT strftime('%Y-%m-%d', created_at) AS day,
  COALESCE(NULLIF(utm_source, ''), 'direct') AS source,
  COUNT(*) AS signups
FROM waitlist
WHERE created_at >= ?
GROUP BY day, source
ORDER BY day`

/** Sign ups per day and `utm_source` since `from`; a sign up without a source counts as direct. */
export async function fetchSignups(opts: {
  token: string
  accountId: string
  databaseId: string
  from: string
  fetch?: Fetch
}): Promise<DaySignups[]> {
  const rows = await queryD1<DaySignups>({ ...opts, sql: SIGNUPS_SQL, params: [opts.from] })
  return rows.map(({ day, source, signups }) => ({ day, source, signups: Number(signups) }))
}

/** Runs one read-only statement on a D1 database and returns its rows. */
async function queryD1<T>(opts: {
  token: string
  accountId: string
  databaseId: string
  sql: string
  params: unknown[]
  fetch?: Fetch
}): Promise<T[]> {
  const fetch = opts.fetch ?? globalThis.fetch
  const res = await fetch(
    `${API}/accounts/${opts.accountId}/d1/database/${opts.databaseId}/query`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql: opts.sql, params: opts.params }),
    },
  )
  const body = (await res.json().catch(() => ({}))) as {
    success?: boolean
    errors?: { message: string }[]
    result?: { results?: T[] }[]
  }
  const rows = body.result?.[0]?.results
  if (!res.ok || !body.success || !rows) {
    const reason = body.errors?.map((e) => e.message).join('; ') || res.statusText
    throw new Error(`D1 query failed (${res.status}): ${reason}`)
  }
  return rows
}

const CLICKS_TABLE_SQL = `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'short_link_clicks'`

const CLICKS_SQL = `SELECT day, channel, page, piece, clicks
FROM short_link_clicks
WHERE day >= ?
ORDER BY day, channel, page, piece`

/**
 * Short link clicks per day and post since `from`, or null when the database has no
 * `short_link_clicks` table: the site of that project does not count its short links.
 */
export async function fetchShortLinkClicks(opts: {
  token: string
  accountId: string
  databaseId: string
  from: string
  fetch?: Fetch
}): Promise<DayClicks[] | null> {
  const tables = await queryD1<{ name: string }>({ ...opts, sql: CLICKS_TABLE_SQL, params: [] })
  if (tables.length === 0) return null
  const rows = await queryD1<DayClicks>({ ...opts, sql: CLICKS_SQL, params: [opts.from] })
  return rows.map((r) => ({ ...r, clicks: Number(r.clicks) }))
}

/** Clicks added up per week and post, oldest week first, then by channel, page and post. */
export function weeklyClicks(days: DayClicks[]): ShortLinkWeekView[] {
  const weeks = new Map<string, ShortLinkWeekView>()
  for (const d of days) {
    const week = weekStart(d.day)
    const key = [week, d.channel, d.page, d.piece].join('\u0000')
    const row = weeks.get(key) ?? {
      week,
      channel: d.channel,
      page: d.page,
      piece: d.piece,
      clicks: 0,
    }
    row.clicks += d.clicks
    weeks.set(key, row)
  }
  return [...weeks.values()].sort(
    (a, b) =>
      a.week.localeCompare(b.week) ||
      a.channel.localeCompare(b.channel) ||
      a.page.localeCompare(b.page) ||
      a.piece.localeCompare(b.piece),
  )
}

/**
 * Visits and sign ups added up per week, oldest first. A week before `visitsFrom` has no visits,
 * page views or conversion: Cloudflare no longer keeps them. With no sign up source (`null`), sign
 * ups and conversion are unknown, not zero.
 */
export function weeklyReport(
  visits: DayVisits[],
  signups: DaySignups[] | null,
  visitsFrom?: string,
): WeekReport[] {
  const weeks = new Map<string, WeekReport>()
  const weekFor = (day: string) => {
    const week = weekStart(day)
    let row = weeks.get(week)
    if (!row) {
      const kept = !visitsFrom || week >= visitsFrom
      row = {
        week,
        visits: kept ? 0 : null,
        pageViews: kept ? 0 : null,
        signups: signups ? 0 : null,
        bySource: {},
        conversion: null,
      }
      weeks.set(week, row)
    }
    return row
  }
  for (const v of visits) {
    const row = weekFor(v.day)
    if (row.visits === null || row.pageViews === null) continue
    row.visits += v.visits
    row.pageViews += v.pageViews
  }
  for (const s of signups ?? []) {
    const row = weekFor(s.day)
    row.signups = (row.signups ?? 0) + s.signups
    row.bySource[s.source] = (row.bySource[s.source] ?? 0) + s.signups
  }
  return [...weeks.values()]
    .sort((a, b) => a.week.localeCompare(b.week))
    .map((row) => ({
      ...row,
      conversion:
        row.visits !== null && row.visits > 0 && row.signups !== null
          ? row.signups / row.visits
          : null,
    }))
}
