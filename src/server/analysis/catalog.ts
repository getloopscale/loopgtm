import { z } from 'zod'

import type { Column, MetricResult as SharedResult, Row, Stat } from '../../shared/analysis'
import type { AnalyticsView } from '../../shared/panel'
import { weekStart } from '../analytics/cloudflare'

/**
 * The metrics a bot may ask for. A bot never writes a query: it names one of these, a period and a
 * cut, and the server reads the data. Each result keeps its rows, the period, the source and the
 * time it was read, so any number in an answer can be traced back to it.
 */

export type { Column, Row, Stat }

/** A metric result, typed with the catalog's metric names. */
export type MetricResult = SharedResult & { metric: MetricName }

/** One prompt the GEO run asks the assistants, with their answers, newest first. */
export type GeoPromptAnswers = {
  prompt: string
  answers: {
    engine: string
    askedAt: Date
    domainCited: boolean | null
    brandMentioned: boolean | null
    error: string | null
  }[]
}

export type PostMeasures = {
  draftId: string
  channel: string
  body: string
  url: string
  publishedAt: string
  impressions: number | null
  engagements: number | null
  /** Followers the LinkedIn page gained from the post; null on X. */
  followers: number | null
}

export type AuditSnapshot = { finishedAt: Date | null; findings: { kind: string }[] }

/** Where the catalog reads from. Production reads the database and the APIs; tests pass fixtures. */
export type AnalysisSources = {
  /** Today, `YYYY-MM-DD`, in UTC. */
  today: () => string
  analytics: (weeks: number) => Promise<AnalyticsView>
  ranks: () => Promise<
    {
      keyword: string
      days: { day: string; clicks: number; impressions: number; position: number }[]
    }[]
  >
  geo: () => Promise<GeoPromptAnswers[]>
  posts: () => Promise<PostMeasures[]>
  audit: () => Promise<AuditSnapshot | null>
}

export const METRIC_NAMES = [
  'traffic',
  'signups_by_source',
  'clicks_by_channel',
  'search',
  'published',
  'keyword_ranks',
  'ai_citations',
  'post_performance',
  'audit_findings',
] as const

export type MetricName = (typeof METRIC_NAMES)[number]

/** What each metric holds, as the model reads it in the tool description. */
export const METRIC_GUIDE: Record<MetricName, string> = {
  traffic:
    'visits, page views, sign ups and conversion (sign ups / visits) per week. Visits come from Cloudflare Web Analytics and are sampled estimates; sign ups are exact. Visits have no source.',
  signups_by_source: 'sign ups per week and per source (the page or campaign that brought them).',
  clicks_by_channel:
    'clicks by people on the short links /go/<page>/<channel>/<piece> per week, channel and post, counted exactly by the site. Crawlers and link previews are not counted. Read it next to signups_by_source to see which channel sends people and which converts them.',
  search: 'Google clicks, impressions and average position per week, from Search Console.',
  published: 'items published per week and per channel (blog, x, linkedin...).',
  keyword_ranks:
    'tracked keywords: per keyword, the latest Google position, the position at the start of the period, the change, and clicks and impressions in the period. With keyword set, that keyword per day.',
  ai_citations:
    'GEO: per AI assistant, in how many of the tracked prompts its latest answer cited the site or named the brand. With by=prompt, one row per prompt and assistant.',
  post_performance:
    'published posts of the last 30 days with their latest impressions and engagements (likes, replies, reposts, quotes, bookmarks added up), most impressions first.',
  audit_findings: 'findings of the latest SEO audit, per kind of problem.',
}

export const metricQuery = z.object({
  metric: z.enum(METRIC_NAMES),
  weeks: z
    .number()
    .int()
    .min(1)
    .max(26)
    .optional()
    .describe('Weekly metrics: how many complete weeks, newest last. Default 8.'),
  include_current_week: z
    .boolean()
    .optional()
    .describe('Weekly metrics: add the week in progress, marked partial. Default false.'),
  days: z
    .number()
    .int()
    .min(1)
    .max(90)
    .optional()
    .describe('keyword_ranks: how many days back. Default 28.'),
  keyword: z.string().min(1).max(200).optional().describe('keyword_ranks: one keyword, per day.'),
  by: z
    .enum(['engine', 'prompt'])
    .optional()
    .describe('ai_citations: per assistant (default) or per prompt and assistant.'),
})

export type MetricQuery = z.infer<typeof metricQuery>

/** A question the catalog cannot answer, with what it can. */
export class MetricUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MetricUnavailableError'
  }
}

const DEFAULT_WEEKS = 8
const DEFAULT_DAYS = 28
const POSTS_SHOWN = 20

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** The weeks a weekly query covers, Mondays, oldest first. */
export function weeksOf(today: string, weeks: number, includeCurrent: boolean): string[] {
  const current = weekStart(today)
  const last = includeCurrent ? current : addDays(current, -7)
  return Array.from({ length: weeks }, (_, i) => addDays(last, -7 * (weeks - 1 - i)))
}

/** Total, latest, previous and change of each measure of a series, oldest row first. */
export function seriesStats(columns: Column[], rows: Row[]): Stat[] {
  const stats: Stat[] = []
  for (const c of columns.filter((col) => col.role === 'measure')) {
    const values = rows
      .map((r) => r[c.key])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    if (values.length === 0) continue
    const unit: Stat['unit'] = c.unit
    const add = (key: string, label: string, value: number, u: Stat['unit'], signed = false) =>
      stats.push({
        key: `${key}`,
        column: c.key,
        label: `${label} ${c.label}`,
        value,
        unit: u,
        signed,
      })
    if (c.additive) {
      add(
        'total',
        'total',
        values.reduce((a, b) => a + b, 0),
        unit,
      )
      add('average', 'weekly average of', values.reduce((a, b) => a + b, 0) / values.length, unit)
    }
    const lastRow = rows[rows.length - 1]
    const prevRow = rows[rows.length - 2]
    const last = lastRow?.[c.key]
    const previous = prevRow?.[c.key]
    if (typeof last === 'number') add('last', 'latest', last, unit)
    if (typeof previous === 'number') add('previous', 'previous', previous, unit)
    if (typeof last === 'number' && typeof previous === 'number') {
      add('change', 'change of', last - previous, unit, true)
      if (previous !== 0)
        add('change_pct', 'change in % of', (last - previous) / previous, 'percent', true)
    }
    add('max', c.lowerIsBetter ? 'worst' : 'highest', Math.max(...values), unit)
    add('min', c.lowerIsBetter ? 'best' : 'lowest', Math.min(...values), unit)
  }
  return stats
}

const week = (): Column => ({ key: 'week', label: 'week', role: 'dimension', unit: 'date' })

/** A source label that says so when the numbers behind it are sample data. */
const withSample = (source: string, view: AnalyticsView) =>
  view.sample ? `${source}, ${view.sample}` : source

async function traffic(sources: AnalysisSources, q: MetricQuery): Promise<MetricResult> {
  const today = sources.today()
  const span = q.weeks ?? DEFAULT_WEEKS
  const wanted = weeksOf(today, span, q.include_current_week ?? false)
  const view = await sources.analytics(span + 1)
  if (view.cloudflare.state !== 'ok') {
    throw new MetricUnavailableError(
      view.cloudflare.state === 'not_configured'
        ? `Cloudflare Web Analytics is not configured (missing ${view.cloudflare.missing.join(', ')}), so there are no visits or sign ups.`
        : view.cloudflare.state === 'no_data'
          ? `Cloudflare Web Analytics has no page views for ${view.cloudflare.hosts.join(' or ')} in this period, so there are no visits or sign ups.`
          : `Cloudflare Web Analytics failed: ${view.cloudflare.error}`,
    )
  }
  const byWeek = new Map(view.cloudflare.weeks.map((w) => [w.week, w]))
  const { signupsConnected } = view.cloudflare
  const columns: Column[] = [
    week(),
    { key: 'visits', label: 'visits', role: 'measure', unit: 'count', additive: true },
    { key: 'page_views', label: 'page views', role: 'measure', unit: 'count', additive: true },
    { key: 'signups', label: 'sign ups', role: 'measure', unit: 'count', additive: true },
    { key: 'conversion', label: 'conversion', role: 'measure', unit: 'ratio' },
  ]
  const rows = wanted.map((w) => {
    const found = byWeek.get(w)
    return {
      week: w,
      visits: found?.visits ?? null,
      page_views: found?.pageViews ?? null,
      signups: found ? found.signups : signupsConnected ? 0 : null,
      conversion: found?.conversion ?? null,
    }
  })
  const notes = ['Visits and page views are sampled estimates from Cloudflare; sign ups are exact.']
  if (rows.some((r) => r.visits === null)) {
    notes.push(
      'A week with no visits value is older than Cloudflare keeps (about six months) or had no data.',
    )
  }
  if (!signupsConnected) {
    notes.push(
      'The project has no sign up source connected, so sign ups and conversion are unknown.',
    )
  }
  if (q.include_current_week) notes.push(`The week of ${wanted[wanted.length - 1]} is in progress.`)
  return {
    metric: 'traffic',
    title: 'Visits and sign ups per week',
    definition: 'Weeks run Monday to Sunday, UTC. Conversion is sign ups divided by visits.',
    source: withSample('Cloudflare Web Analytics and the waiting list', view),
    ...(view.sample ? { sample: true } : {}),
    from: wanted[0]!,
    to: addDays(wanted[wanted.length - 1]!, 6),
    columns,
    rows,
    stats: seriesStats(columns, rows),
    notes,
  }
}

async function signupsBySource(sources: AnalysisSources, q: MetricQuery): Promise<MetricResult> {
  const today = sources.today()
  const span = q.weeks ?? DEFAULT_WEEKS
  const wanted = weeksOf(today, span, q.include_current_week ?? false)
  const view = await sources.analytics(span + 1)
  if (view.cloudflare.state !== 'ok') {
    throw new MetricUnavailableError(
      'Sign ups by source come from Cloudflare, which is not available now.',
    )
  }
  if (!view.cloudflare.signupsConnected) {
    throw new MetricUnavailableError(
      'The project has no sign up source connected, so there are no sign ups by source.',
    )
  }
  const inRange = view.cloudflare.weeks.filter((w) => wanted.includes(w.week))
  const rows: Row[] = []
  for (const w of inRange) {
    for (const [source, signups] of Object.entries(w.bySource).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      rows.push({ week: w.week, source, signups })
    }
  }
  const totals = new Map<string, number>()
  for (const r of rows)
    totals.set(String(r.source), (totals.get(String(r.source)) ?? 0) + Number(r.signups))
  const stats: Stat[] = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([source, value]) => ({
      key: `total_${source.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      column: 'signups',
      label: `total sign ups from ${source}`,
      value,
      unit: 'count' as const,
      signed: false,
    }))
  stats.unshift({
    key: 'total',
    column: 'signups',
    label: 'total sign ups',
    value: [...totals.values()].reduce((a, b) => a + b, 0),
    unit: 'count',
    signed: false,
  })
  return {
    metric: 'signups_by_source',
    title: 'Sign ups per week and source',
    definition: 'Weeks run Monday to Sunday, UTC. The source is what the waiting list recorded.',
    source: withSample('the waiting list (Cloudflare D1)', view),
    ...(view.sample ? { sample: true } : {}),
    from: wanted[0]!,
    to: addDays(wanted[wanted.length - 1]!, 6),
    columns: [
      week(),
      { key: 'source', label: 'source', role: 'dimension', unit: 'text' },
      { key: 'signups', label: 'sign ups', role: 'measure', unit: 'count', additive: true },
    ],
    rows,
    stats,
    notes: rows.length === 0 ? ['No sign ups in these weeks.'] : [],
  }
}

async function clicksByChannel(sources: AnalysisSources, q: MetricQuery): Promise<MetricResult> {
  const today = sources.today()
  const span = q.weeks ?? DEFAULT_WEEKS
  const wanted = weeksOf(today, span, q.include_current_week ?? false)
  const view = await sources.analytics(span + 1)
  const links = view.shortLinks
  if (links.state !== 'ok') {
    const why: Record<Exclude<typeof links.state, 'ok'>, string> = {
      not_connected:
        'The project has no sign up database connected, which is where the site counts its short link clicks.',
      not_tracked:
        'The sign up database has no short_link_clicks table: this site does not count its short links.',
      failed: 'Reading the short link clicks failed.',
    }
    throw new MetricUnavailableError(
      `${why[links.state]}${'error' in links ? ` ${links.error}` : ''} There are no clicks per channel.`,
    )
  }
  const rows: Row[] = links.weeks
    .filter((w) => wanted.includes(w.week))
    .map((w) => ({
      week: w.week,
      channel: w.channel,
      page: w.page,
      piece: w.piece,
      clicks: w.clicks,
    }))
  const totals = new Map<string, number>()
  for (const r of rows)
    totals.set(String(r.channel), (totals.get(String(r.channel)) ?? 0) + Number(r.clicks))
  const stats: Stat[] = [...totals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([channel, value]) => ({
      key: `total_${channel.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      column: 'clicks',
      label: `total clicks from ${channel}`,
      value,
      unit: 'count' as const,
      signed: false,
    }))
  stats.unshift({
    key: 'total',
    column: 'clicks',
    label: 'total clicks',
    value: [...totals.values()].reduce((a, b) => a + b, 0),
    unit: 'count',
    signed: false,
  })
  return {
    metric: 'clicks_by_channel',
    title: 'Short link clicks per week, channel and post',
    definition:
      'Weeks run Monday to Sunday, UTC. A click is a browser opening /go/<page>/<channel>/<piece>; crawlers, link preview bots and scripts are not counted. Counting started on 2026-12-21, so earlier weeks have no clicks.',
    source: withSample('the short link counter of the site (Cloudflare D1)', view),
    ...(view.sample ? { sample: true } : {}),
    from: wanted[0]!,
    to: addDays(wanted[wanted.length - 1]!, 6),
    columns: [
      week(),
      { key: 'channel', label: 'channel', role: 'dimension', unit: 'text' },
      { key: 'page', label: 'page', role: 'dimension', unit: 'text' },
      { key: 'piece', label: 'post', role: 'dimension', unit: 'text' },
      { key: 'clicks', label: 'clicks', role: 'measure', unit: 'count', additive: true },
    ],
    rows,
    stats,
    notes: rows.length === 0 ? ['No short link clicks in these weeks.'] : [],
  }
}

async function search(sources: AnalysisSources, q: MetricQuery): Promise<MetricResult> {
  const today = sources.today()
  const span = q.weeks ?? DEFAULT_WEEKS
  const wanted = weeksOf(today, span, q.include_current_week ?? false)
  const view = await sources.analytics(span + 1)
  const sc = view.searchConsole
  if (sc.state !== 'ok') {
    const why: Record<Exclude<typeof sc.state, 'ok'>, string> = {
      not_configured: 'Google is not configured on this server.',
      not_connected: 'Google is not connected: the owner connects it on the Setup page.',
      no_property: 'Search Console has no property for this site.',
      failed: 'Search Console failed.',
    }
    throw new MetricUnavailableError(
      `${why[sc.state]}${'error' in sc ? ` ${sc.error}` : ''} There are no Google clicks or positions.`,
    )
  }
  const byWeek = new Map(sc.weeks.map((w) => [w.week, w]))
  const columns: Column[] = [
    week(),
    { key: 'clicks', label: 'Google clicks', role: 'measure', unit: 'count', additive: true },
    {
      key: 'impressions',
      label: 'Google impressions',
      role: 'measure',
      unit: 'count',
      additive: true,
    },
    {
      key: 'position',
      label: 'average position',
      role: 'measure',
      unit: 'position',
      lowerIsBetter: true,
    },
  ]
  const rows = wanted.map((w) => {
    const found = byWeek.get(w)
    return {
      week: w,
      clicks: found?.clicks ?? 0,
      impressions: found?.impressions ?? 0,
      position: found?.position ?? null,
    }
  })
  return {
    metric: 'search',
    title: 'Google search per week',
    definition:
      'Weeks run Monday to Sunday, UTC. Position is the average of each impression, weighted by impressions; 1 is the top.',
    source: withSample(`Google Search Console (${sc.site})`, view),
    ...(view.sample ? { sample: true } : {}),
    from: wanted[0]!,
    to: addDays(wanted[wanted.length - 1]!, 6),
    columns,
    rows,
    stats: seriesStats(columns, rows),
    notes: [
      'Search Console data arrives two to three days late, so the latest days can still grow.',
    ],
  }
}

async function published(sources: AnalysisSources, q: MetricQuery): Promise<MetricResult> {
  const today = sources.today()
  const span = q.weeks ?? DEFAULT_WEEKS
  const wanted = weeksOf(today, span, q.include_current_week ?? false)
  const view = await sources.analytics(span + 1)
  const sums = new Map<string, number>()
  for (const p of view.published) {
    if (!wanted.includes(p.week)) continue
    const key = `${p.week}|${p.channel}`
    sums.set(key, (sums.get(key) ?? 0) + p.published)
  }
  const rows: Row[] = [...sums.entries()]
    .map(([key, items]) => {
      const [w, channel] = key.split('|')
      return { week: w!, channel: channel!, items }
    })
    .sort((a, b) => a.week.localeCompare(b.week) || a.channel.localeCompare(b.channel))
  const totals = new Map<string, number>()
  for (const r of rows)
    totals.set(String(r.channel), (totals.get(String(r.channel)) ?? 0) + Number(r.items))
  const stats: Stat[] = [
    {
      key: 'total',
      column: 'items',
      label: 'total items published',
      value: [...totals.values()].reduce((a, b) => a + b, 0),
      unit: 'count',
      signed: false,
    },
    ...[...totals.entries()].map(([channel, value]) => ({
      key: `total_${channel}`,
      column: 'items',
      label: `total items published on ${channel}`,
      value,
      unit: 'count' as const,
      signed: false,
    })),
  ]
  // The cadence: every channel of the newest week shown, and of the week before. A plan to publish
  // more is measured against `last`.
  const weekItems = (w: string | undefined) =>
    rows.filter((r) => r.week === w).reduce((sum, r) => sum + Number(r.items), 0)
  if (wanted.length >= 2) {
    stats.push(
      {
        key: 'last',
        column: 'items',
        label: 'items published in the last complete week',
        value: weekItems(wanted[wanted.length - 1]),
        unit: 'count',
        signed: false,
      },
      {
        key: 'previous',
        column: 'items',
        label: 'items published in the week before the last',
        value: weekItems(wanted[wanted.length - 2]),
        unit: 'count',
        signed: false,
      },
    )
  }
  return {
    metric: 'published',
    title: 'Items published per week and channel',
    definition:
      'Weeks run Monday to Sunday, UTC. An item is a post, reply or article that went out.',
    source: 'the approval queue (published cards)',
    from: wanted[0]!,
    to: addDays(wanted[wanted.length - 1]!, 6),
    columns: [
      week(),
      { key: 'channel', label: 'channel', role: 'dimension', unit: 'text' },
      { key: 'items', label: 'items published', role: 'measure', unit: 'count', additive: true },
    ],
    rows,
    stats,
    notes: rows.length === 0 ? ['Nothing was published in these weeks.'] : [],
  }
}

async function keywordRanks(sources: AnalysisSources, q: MetricQuery): Promise<MetricResult> {
  const today = sources.today()
  const days = q.days ?? DEFAULT_DAYS
  const from = addDays(today, -days)
  const history = await sources.ranks()
  if (history.length === 0) {
    throw new MetricUnavailableError(
      'No keywords are tracked yet. The owner adds them on the SEO screen.',
    )
  }
  const definition =
    'Position is the average Google position of the day for that keyword, from Search Console; 1 is the top. A day without impressions has no position.'
  if (q.keyword) {
    const wantedKeyword = q.keyword.trim().toLowerCase()
    const found = history.find((h) => h.keyword.toLowerCase() === wantedKeyword)
    if (!found) {
      throw new MetricUnavailableError(
        `"${q.keyword}" is not tracked. Tracked keywords: ${history.map((h) => h.keyword).join(', ')}.`,
      )
    }
    const columns: Column[] = [
      { key: 'day', label: 'day', role: 'dimension', unit: 'date' },
      {
        key: 'position',
        label: 'position',
        role: 'measure',
        unit: 'position',
        lowerIsBetter: true,
      },
      { key: 'clicks', label: 'clicks', role: 'measure', unit: 'count', additive: true },
      { key: 'impressions', label: 'impressions', role: 'measure', unit: 'count', additive: true },
    ]
    const rows = found.days
      .filter((d) => d.day >= from)
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((d) => ({
        day: d.day,
        position: d.position,
        clicks: d.clicks,
        impressions: d.impressions,
      }))
    if (rows.length === 0) {
      throw new MetricUnavailableError(
        `"${found.keyword}" had no impressions in the last ${days} days.`,
      )
    }
    return {
      metric: 'keyword_ranks',
      title: `Google position of "${found.keyword}" per day`,
      definition,
      source: 'Google Search Console, read daily',
      from: rows[0]!.day,
      to: rows[rows.length - 1]!.day,
      columns,
      rows,
      stats: seriesStats(columns, rows).filter((s) => s.key !== 'average'),
      notes: [],
    }
  }
  const rows: Row[] = history.map((h) => {
    const inRange = h.days.filter((d) => d.day >= from).sort((a, b) => a.day.localeCompare(b.day))
    const first = inRange[0]
    const last = inRange[inRange.length - 1]
    return {
      keyword: h.keyword,
      position: last?.position ?? null,
      start_position: first?.position ?? null,
      change: first && last ? last.position - first.position : null,
      clicks: inRange.reduce((a, d) => a + d.clicks, 0),
      impressions: inRange.reduce((a, d) => a + d.impressions, 0),
    }
  })
  return {
    metric: 'keyword_ranks',
    title: 'Tracked keywords',
    definition: `${definition} Change is the latest position minus the first in the period: a negative change moved up.`,
    source: 'Google Search Console, read daily',
    from,
    to: today,
    columns: [
      { key: 'keyword', label: 'keyword', role: 'dimension', unit: 'text' },
      {
        key: 'position',
        label: 'latest position',
        role: 'measure',
        unit: 'position',
        lowerIsBetter: true,
      },
      {
        key: 'start_position',
        label: 'position at the start',
        role: 'measure',
        unit: 'position',
        lowerIsBetter: true,
      },
      {
        key: 'change',
        label: 'change of position',
        role: 'measure',
        unit: 'position',
        lowerIsBetter: true,
      },
      { key: 'clicks', label: 'clicks', role: 'measure', unit: 'count', additive: true },
      { key: 'impressions', label: 'impressions', role: 'measure', unit: 'count', additive: true },
    ],
    rows,
    stats: [],
    notes: rows.some((r) => r.position === null)
      ? ['A keyword without a position had no impressions in the period.']
      : [],
  }
}

async function aiCitations(sources: AnalysisSources, q: MetricQuery): Promise<MetricResult> {
  const prompts = await sources.geo()
  if (prompts.length === 0) {
    throw new MetricUnavailableError('No GEO prompts yet. The owner adds them on the GEO screen.')
  }
  const latest = prompts.flatMap((p) => {
    const seen = new Map<string, GeoPromptAnswers['answers'][number]>()
    for (const a of p.answers) if (!a.error && !seen.has(a.engine)) seen.set(a.engine, a)
    return [...seen.values()].map((a) => ({ prompt: p.prompt, ...a }))
  })
  if (latest.length === 0)
    throw new MetricUnavailableError('No assistant has answered the GEO prompts yet.')
  const dates = latest.map((a) => a.askedAt.toISOString().slice(0, 10)).sort()
  const base = {
    metric: 'ai_citations' as const,
    definition:
      'Each tracked prompt is asked to each assistant. Cited: the latest answer linked the site. Named: it mentioned the brand. Answers that failed are left out.',
    source: 'GEO runs (ChatGPT, Gemini and the other assistants set up)',
    from: dates[0]!,
    to: dates[dates.length - 1]!,
    notes: [] as string[],
  }
  if (q.by === 'prompt') {
    return {
      ...base,
      title: 'AI answers per prompt and assistant',
      columns: [
        { key: 'prompt', label: 'prompt', role: 'dimension', unit: 'text' },
        { key: 'engine', label: 'assistant', role: 'dimension', unit: 'text' },
        { key: 'cited', label: 'cited the site', role: 'measure', unit: 'count' },
        { key: 'named', label: 'named the brand', role: 'measure', unit: 'count' },
      ],
      rows: latest.map((a) => ({
        prompt: a.prompt,
        engine: a.engine,
        cited: a.domainCited ? 1 : 0,
        named: a.brandMentioned ? 1 : 0,
      })),
      stats: [],
      notes: ['cited and named are 1 for yes and 0 for no.'],
    }
  }
  const engines = [...new Set(latest.map((a) => a.engine))].sort()
  const rows = engines.map((engine) => {
    const mine = latest.filter((a) => a.engine === engine)
    const cited = mine.filter((a) => a.domainCited).length
    return {
      engine,
      prompts: mine.length,
      cited,
      named: mine.filter((a) => a.brandMentioned).length,
      cited_rate: mine.length > 0 ? cited / mine.length : null,
    }
  })
  return {
    ...base,
    title: 'AI answers that cite the site, per assistant',
    columns: [
      { key: 'engine', label: 'assistant', role: 'dimension', unit: 'text' },
      { key: 'prompts', label: 'prompts answered', role: 'measure', unit: 'count', additive: true },
      {
        key: 'cited',
        label: 'answers citing the site',
        role: 'measure',
        unit: 'count',
        additive: true,
      },
      {
        key: 'named',
        label: 'answers naming the brand',
        role: 'measure',
        unit: 'count',
        additive: true,
      },
      { key: 'cited_rate', label: 'share citing the site', role: 'measure', unit: 'ratio' },
    ],
    rows,
    stats: [],
  }
}

async function postPerformance(sources: AnalysisSources): Promise<MetricResult> {
  const posts = await sources.posts()
  if (posts.length === 0) {
    throw new MetricUnavailableError(
      'No published post of the last 30 days has metrics yet. Metrics are read for X posts and LinkedIn page posts by the post-metrics task.',
    )
  }
  const sorted = [...posts].sort((a, b) => (b.impressions ?? -1) - (a.impressions ?? -1))
  const shown = sorted.slice(0, POSTS_SHOWN)
  const rows = shown.map((p) => ({
    post: p.body.replace(/\s+/g, ' ').slice(0, 80),
    channel: p.channel,
    published: p.publishedAt.slice(0, 10),
    impressions: p.impressions,
    engagements: p.engagements,
    followers: p.followers,
    url: p.url,
  }))
  const dates = rows.map((r) => r.published).sort()
  return {
    metric: 'post_performance',
    title: 'Posts of the last 30 days',
    definition:
      'The latest metrics read for each published post. Engagements add up likes (reactions on LinkedIn), replies, reposts, quotes and bookmarks. Followers are those a LinkedIn page gained from the post.',
    source: "the X API and the LinkedIn page's post analytics, read by the post-metrics task",
    from: dates[0]!,
    to: dates[dates.length - 1]!,
    columns: [
      { key: 'post', label: 'post', role: 'dimension', unit: 'text' },
      { key: 'channel', label: 'channel', role: 'dimension', unit: 'text' },
      { key: 'published', label: 'published', role: 'dimension', unit: 'date' },
      { key: 'impressions', label: 'impressions', role: 'measure', unit: 'count', additive: true },
      { key: 'engagements', label: 'engagements', role: 'measure', unit: 'count', additive: true },
      {
        key: 'followers',
        label: 'followers gained',
        role: 'measure',
        unit: 'count',
        additive: true,
      },
      { key: 'url', label: 'link', role: 'dimension', unit: 'text' },
    ],
    rows,
    stats: [],
    notes:
      sorted.length > POSTS_SHOWN
        ? [`Showing the ${POSTS_SHOWN} with most impressions of ${sorted.length}.`]
        : [],
  }
}

async function auditFindings(sources: AnalysisSources): Promise<MetricResult> {
  const audit = await sources.audit()
  if (!audit || !audit.finishedAt) {
    throw new MetricUnavailableError(
      'There is no finished SEO audit yet. It can be started with start_task.',
    )
  }
  const counts = new Map<string, number>()
  for (const f of audit.findings) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1)
  const rows = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([kind, findings]) => ({ kind, findings }))
  const day = audit.finishedAt.toISOString().slice(0, 10)
  return {
    metric: 'audit_findings',
    title: 'Findings of the latest SEO audit',
    definition: 'Each finding is one problem on one page.',
    source: `the SEO audit finished on ${day}`,
    from: day,
    to: day,
    columns: [
      { key: 'kind', label: 'kind of problem', role: 'dimension', unit: 'text' },
      { key: 'findings', label: 'findings', role: 'measure', unit: 'count', additive: true },
    ],
    rows,
    stats: [
      {
        key: 'total',
        column: 'findings',
        label: 'total findings',
        value: audit.findings.length,
        unit: 'count',
        signed: false,
      },
    ],
    notes: [],
  }
}

/** Reads one metric. Throws {@link MetricUnavailableError} when the data is not there. */
export async function runMetric(
  sources: AnalysisSources,
  query: MetricQuery,
): Promise<MetricResult> {
  switch (query.metric) {
    case 'traffic':
      return traffic(sources, query)
    case 'signups_by_source':
      return signupsBySource(sources, query)
    case 'clicks_by_channel':
      return clicksByChannel(sources, query)
    case 'search':
      return search(sources, query)
    case 'published':
      return published(sources, query)
    case 'keyword_ranks':
      return keywordRanks(sources, query)
    case 'ai_citations':
      return aiCitations(sources, query)
    case 'post_performance':
      return postPerformance(sources)
    case 'audit_findings':
      return auditFindings(sources)
  }
}
