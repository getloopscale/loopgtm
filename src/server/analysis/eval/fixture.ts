import type { AnalyticsView } from '../../../shared/panel'
import { weekStart } from '../../analytics/cloudflare'
import type { AnalysisSources, AuditSnapshot, GeoPromptAnswers, PostMeasures } from '../catalog'

/**
 * A made up project the analyst evaluation asks about. Its weeks and days are counted back from
 * today, so the dates the bot sees are real ones; every value is fixed, so the expected answers
 * can be worked out by hand.
 */

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

type FixtureWeek = {
  visits: number
  pageViews: number
  signups: Record<string, number>
  clicks: number
  impressions: number
  position: number
}

/** Visits, sign ups by source and Google numbers of the ten complete weeks, oldest first. */
const WEEKS: FixtureWeek[] = [
  {
    visits: 410,
    pageViews: 980,
    signups: { organic: 1, x: 1 },
    clicks: 12,
    impressions: 610,
    position: 14.2,
  },
  {
    visits: 380,
    pageViews: 900,
    signups: { organic: 1 },
    clicks: 10,
    impressions: 640,
    position: 13.9,
  },
  {
    visits: 520,
    pageViews: 1210,
    signups: { organic: 2, x: 1 },
    clicks: 15,
    impressions: 700,
    position: 13.1,
  },
  {
    visits: 610,
    pageViews: 1420,
    signups: { organic: 1, linkedin: 1 },
    clicks: 18,
    impressions: 820,
    position: 12.4,
  },
  {
    visits: 590,
    pageViews: 1330,
    signups: { organic: 2, x: 2 },
    clicks: 21,
    impressions: 900,
    position: 11.8,
  },
  {
    visits: 700,
    pageViews: 1650,
    signups: { organic: 2, linkedin: 1 },
    clicks: 26,
    impressions: 1010,
    position: 11.2,
  },
  {
    visits: 1240,
    pageViews: 3020,
    signups: { organic: 3, x: 2, newsletter: 1 },
    clicks: 44,
    impressions: 1480,
    position: 10.5,
  },
  {
    visits: 650,
    pageViews: 1490,
    signups: { organic: 1 },
    clicks: 31,
    impressions: 1350,
    position: 9.8,
  },
  {
    visits: 820,
    pageViews: 1910,
    signups: { organic: 3, linkedin: 2 },
    clicks: 38,
    impressions: 1600,
    position: 9.1,
  },
  {
    visits: 905,
    pageViews: 2150,
    signups: { organic: 4, x: 3, newsletter: 1 },
    clicks: 47,
    impressions: 1720,
    position: 8.6,
  },
]

/** The week in progress, so far. */
const CURRENT: FixtureWeek = {
  visits: 230,
  pageViews: 540,
  signups: { organic: 1 },
  clicks: 9,
  impressions: 400,
  position: 8.4,
}

/** Items published per complete week (same order as WEEKS) and channel. */
const PUBLISHED: Record<string, number>[] = [
  { blog: 1, x: 3 },
  { x: 2 },
  { blog: 1, x: 4 },
  { blog: 2, x: 3, linkedin: 1 },
  { x: 5 },
  { blog: 1, x: 4, linkedin: 1 },
  { blog: 2, x: 6, linkedin: 2 },
  { blog: 1, x: 3 },
  { blog: 1, x: 5, linkedin: 1 },
  { blog: 2, x: 4, linkedin: 1 },
]

export const KEYWORDS = ['agent hosting', 'deploy ai agents', 'ai agent platform'] as const

/** The position of each keyword 40 days ago and today; the days between move in a straight line. */
const RANK_PATH: Record<
  (typeof KEYWORDS)[number],
  { start: number; end: number; clicks: number; impressions: number }
> = {
  'agent hosting': { start: 18.5, end: 7.5, clicks: 2, impressions: 40 },
  'deploy ai agents': { start: 9.0, end: 12.0, clicks: 1, impressions: 25 },
  'ai agent platform': { start: 31.0, end: 24.0, clicks: 0, impressions: 12 },
}

export const GEO_PROMPTS = [
  'best platform to host ai agents',
  'how to deploy an ai agent',
  'vercel alternative for agents',
  'where to run long running agents',
  'cheapest way to host an agent',
] as const

/** Which prompts each assistant's latest answer cited the site for, and named the brand for. */
const GEO_CITED: Record<string, { cited: number[]; named: number[] }> = {
  chatgpt: { cited: [0, 2], named: [0, 1, 2] },
  gemini: { cited: [0], named: [0] },
}

export const POSTS = [
  {
    body: 'We shipped one-click deploys for agents.',
    channel: 'x',
    daysAgo: 3,
    impressions: 4210,
    engagements: 96,
  },
  {
    body: 'Why long running agents need their own runtime.',
    channel: 'x',
    daysAgo: 6,
    impressions: 1880,
    engagements: 41,
  },
  {
    body: 'Thread: five mistakes when hosting an agent.',
    channel: 'x',
    daysAgo: 9,
    impressions: 2650,
    engagements: 73,
  },
  {
    body: 'Agents that wake up on a schedule, explained.',
    channel: 'x',
    daysAgo: 13,
    impressions: 990,
    engagements: 12,
  },
  {
    body: 'Our pricing is the same as Vercel for teams.',
    channel: 'x',
    daysAgo: 20,
    impressions: 1430,
    engagements: 30,
  },
  {
    body: 'A short demo of the deploy flow.',
    channel: 'x',
    daysAgo: 26,
    impressions: 610,
    engagements: 8,
  },
]

const AUDIT_KINDS: Record<string, number> = {
  missing_meta_description: 6,
  broken_link: 4,
  slow_page: 3,
  missing_alt_text: 5,
  duplicate_title: 1,
}

export type EvalWorld = {
  today: string
  /** Mondays of the complete weeks, oldest first, the same length as the fixture weeks. */
  weeks: string[]
  currentWeek: string
  sources: AnalysisSources
  analytics: (weeks: number) => AnalyticsView
  ranks: Awaited<ReturnType<AnalysisSources['ranks']>>
  geo: GeoPromptAnswers[]
  posts: PostMeasures[]
  audit: AuditSnapshot
  values: {
    weeks: typeof WEEKS
    published: typeof PUBLISHED
    rankPath: typeof RANK_PATH
    geoCited: typeof GEO_CITED
    auditKinds: typeof AUDIT_KINDS
  }
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0)

/** The evaluation's project, as of `now`. */
export function evalWorld(now = new Date()): EvalWorld {
  const today = now.toISOString().slice(0, 10)
  const currentWeek = weekStart(today)
  const weeks = WEEKS.map((_, i) => addDays(currentWeek, -7 * (WEEKS.length - i)))
  const all = [
    ...WEEKS.map((w, i) => ({ week: weeks[i]!, ...w })),
    { week: currentWeek, ...CURRENT },
  ]

  const analytics = (span: number): AnalyticsView => {
    const shown = all.slice(-span)
    const publishedRows = PUBLISHED.map((p, i) => ({ week: weeks[i]!, p }))
    return {
      from: shown[0]!.week,
      cloudflare: {
        state: 'ok',
        signupsConnected: true,
        weeks: shown.map((w) => ({
          week: w.week,
          visits: w.visits,
          pageViews: w.pageViews,
          signups: sum(w.signups),
          bySource: { ...w.signups },
          conversion: sum(w.signups) / w.visits,
        })),
      },
      shortLinks: { state: 'not_tracked' },
      searchConsole: {
        state: 'ok',
        site: 'sc-domain:demo.example',
        weeks: shown.map((w) => ({
          week: w.week,
          clicks: w.clicks,
          impressions: w.impressions,
          position: w.position,
        })),
      },
      published: publishedRows
        .filter((r) => r.week >= shown[0]!.week)
        .flatMap((r) =>
          Object.entries(r.p).map(([channel, published]) => ({
            week: r.week,
            agent: channel === 'blog' ? 'writer' : channel,
            channel,
            published,
          })),
        ),
    }
  }

  const ranks = KEYWORDS.map((keyword) => {
    const path = RANK_PATH[keyword]
    const days = Array.from({ length: 41 }, (_, i) => {
      const day = addDays(today, -40 + i)
      const position = Math.round((path.start + ((path.end - path.start) * i) / 40) * 10) / 10
      return {
        day,
        clicks: i % 10 === 0 ? path.clicks : 0,
        impressions: path.impressions,
        position,
      }
    })
    return { id: keyword, keyword, days }
  })

  const asked = new Date(`${addDays(today, -1)}T09:00:00Z`)
  const geo: GeoPromptAnswers[] = GEO_PROMPTS.map((prompt, i) => ({
    prompt,
    answers: Object.entries(GEO_CITED).map(([engine, marks]) => ({
      engine,
      askedAt: asked,
      domainCited: marks.cited.includes(i),
      brandMentioned: marks.named.includes(i),
      error: null,
    })),
  }))

  const posts: PostMeasures[] = POSTS.map((p, i) => ({
    followers: null,
    draftId: `post-${i + 1}`,
    channel: p.channel,
    body: p.body,
    url: `https://x.com/demo/status/${1000 + i}`,
    publishedAt: `${addDays(today, -p.daysAgo)}T14:00:00.000Z`,
    impressions: p.impressions,
    engagements: p.engagements,
  }))

  const audit: AuditSnapshot = {
    finishedAt: new Date(`${addDays(today, -2)}T12:00:00Z`),
    findings: Object.entries(AUDIT_KINDS).flatMap(([kind, n]) =>
      Array.from({ length: n }, () => ({ kind })),
    ),
  }

  return {
    today,
    weeks,
    currentWeek,
    analytics,
    ranks,
    geo,
    posts,
    audit,
    sources: {
      today: () => today,
      analytics: async (span) => analytics(span),
      ranks: async () => ranks,
      geo: async () => geo,
      posts: async () => posts,
      audit: async () => audit,
    },
    values: {
      weeks: WEEKS,
      published: PUBLISHED,
      rankPath: RANK_PATH,
      geoCited: GEO_CITED,
      auditKinds: AUDIT_KINDS,
    },
  }
}

let shared: EvalWorld | null = null

/** One world for a whole evaluation run, so the tools and the grader read the same dates. */
export function sharedEvalWorld(): EvalWorld {
  shared ??= evalWorld()
  return shared
}
