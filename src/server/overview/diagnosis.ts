/**
 * The diagnosis on top of the overview: from the numbers of the last 28 days, the state of each
 * area, the two or three facts that matter most, and at most three things to do, by impact. Pure:
 * no I/O and no model. It answers codes and numbers; the panel writes the sentences in each
 * language. "Recent" is the last 7 complete days and "previous" the 7 before them, rolling.
 */
import type {
  OverviewAction,
  OverviewArea,
  OverviewAreas,
  OverviewDiagnosis,
  OverviewFinding,
  OverviewNeed,
  OverviewStatus,
  OverviewView,
} from '../../shared/panel'

export type DiagnosisInput = Pick<
  OverviewView,
  'days' | 'visits' | 'signups' | 'search' | 'published' | 'geo' | 'audit'
> & { needs: OverviewNeed[] }

/**
 * Visits fell by 30% or more against the previous 7 days. A small site's visits swing by about a
 * fifth from one week to the next with nothing changed, so a smaller fall is not called a fall.
 */
export const VISITS_FALL = 0.3

/** Visits rose by 30% or more: the same margin as the fall, past the weekly swing. */
export const VISITS_RISE = 0.3

/**
 * Under 20 in the previous 7 days (about 3 a day) a percentage is noise: going from 4 to 2 is a
 * fall of 50%. Below it, visits and impressions are not compared.
 */
export const MIN_TO_COMPARE = 20

/**
 * Fewer than 1 click per 50 impressions over 28 days: people see the site in Google and almost
 * never choose it, which points at the title and description of the result or at a page too far
 * down. A judgement to tune with the projects' own numbers, not a published benchmark.
 */
export const LOW_CTR = 0.02

/** Under 50 impressions in 28 days, one click more or less swings the CTR too much to judge. */
export const MIN_IMPRESSIONS_FOR_CTR = 50

/**
 * The average position got worse by 3 places or more. It moves by one or two places from week to
 * week as the mix of searches changes; three is a real move, such as leaving the first page.
 */
export const POSITION_WORSE_BY = 3

/** Findings that break a page for every visitor, so the site reads bad rather than to tidy up. */
export const BROKEN_KINDS: readonly string[] = ['bad_status', 'broken_link']

export const MAX_ACTIONS = 3
export const MAX_HEADLINE = 3

/**
 * The actions by impact, first wins. Broken work first: a failed run or card means the team is
 * not delivering. Then the agents' only model. Then cards that wait, work already done that one
 * tap sends out. Then growth: publishing feeds every other number; the measurement connections
 * come next because without them an area is blind; then AI answers, the site fixes, the Google
 * result and the sign up path. A social account is one channel more, so it comes last.
 */
export const ACTION_RANK: readonly OverviewAction['kind'][] = [
  'fix_failed_runs',
  'fix_failed_cards',
  'connect_chatgpt',
  'review_cards',
  'publish',
  'connect_google',
  'connect_cloudflare',
  'get_cited',
  'fix_seo',
  'improve_search',
  'check_signups',
  'connect_social',
]

/**
 * The findings by weight for the headline. What failed comes first; then the growth story, from
 * the number every other one follows (visits) to the one the owner can act on soonest. Cards that
 * wait are already an action, so they only reach the headline when little else is wrong.
 */
export const FINDING_RANK: readonly OverviewFinding['code'][] = [
  'failed_runs',
  'failed_cards',
  'agents_offline',
  'visits_fell',
  'no_publications',
  'low_ctr',
  'ai_not_cited',
  'position_worse',
  'no_signups',
  'audit_open',
  'cards_waiting',
  'visits_rose',
  'source_missing',
  'all_clear',
]

/** The days of each rolling window: the last 7 complete days, and the 7 before them. */
export const WINDOW = 7
/** Reasons a source is missing that a connection on Setup fixes, as opposed to a failure. */
const CONNECTABLE = new Set(['not_configured', 'not_connected', 'no_property'])

const sum = (values: readonly (number | null)[]) => values.reduce<number>((a, v) => a + (v ?? 0), 0)

/** The last 7 values ending at `end` (inclusive), and the 7 before them. */
export function rolling<T>(values: readonly T[], end = values.length - 1) {
  return {
    recent: values.slice(Math.max(0, end - WINDOW + 1), end + 1),
    previous: values.slice(Math.max(0, end - 2 * WINDOW + 1), Math.max(0, end - WINDOW + 1)),
  }
}

const change = (recent: number, previous: number) =>
  previous >= MIN_TO_COMPARE ? (recent - previous) / previous : null

const percent = (fraction: number) => Math.round(Math.abs(fraction) * 100)

type AreaResult<A extends OverviewArea> = { area: OverviewAreas[A]; findings: OverviewFinding[] }

const missing = (area: OverviewArea): OverviewFinding => ({ code: 'source_missing', area })

function visitsArea(input: DiagnosisInput): AreaResult<'visits'> {
  if (input.visits.state !== 'ok') {
    return {
      area: { status: 'unknown', code: 'missing', recent: null, previous: null, change: null },
      findings: [missing('visits')],
    }
  }
  const w = rolling(input.visits.value.daily)
  const recent = sum(w.recent)
  const previous = sum(w.previous)
  const delta = change(recent, previous)
  const base = { recent, previous, change: delta }
  if (delta === null) {
    return recent >= MIN_TO_COMPARE
      ? { area: { ...base, status: 'good', code: 'rising' }, findings: [] }
      : { area: { ...base, status: 'warn', code: 'low' }, findings: [] }
  }
  if (delta <= -VISITS_FALL) {
    return {
      area: { ...base, status: 'bad', code: 'falling' },
      findings: [{ code: 'visits_fell', percent: percent(delta), recent, previous }],
    }
  }
  if (delta >= VISITS_RISE) {
    return {
      area: { ...base, status: 'good', code: 'rising' },
      findings: [{ code: 'visits_rose', percent: percent(delta), recent, previous }],
    }
  }
  return { area: { ...base, status: 'good', code: 'steady' }, findings: [] }
}

function signupsArea(input: DiagnosisInput, visits: number): AreaResult<'signups'> {
  if (input.signups.state !== 'ok') {
    return {
      area: { status: 'unknown', code: 'missing', recent: null, total: null },
      findings: [missing('signups')],
    }
  }
  const daily = input.signups.value.daily
  const recent = sum(rolling(daily).recent)
  const total = sum(daily)
  return recent === 0
    ? {
        area: { status: 'bad', code: 'stalled', recent, total },
        findings: [{ code: 'no_signups', visits }],
      }
    : { area: { status: 'good', code: 'coming', recent, total }, findings: [] }
}

/** The average position of some days, weighted by their impressions; null without impressions. */
export function weightedPosition(impressions: (number | null)[], position: (number | null)[]) {
  let weight = 0
  let total = 0
  impressions.forEach((count, i) => {
    const p = position[i]
    if (!count || p === null || p === undefined) return
    weight += count
    total += count * p
  })
  return weight > 0 ? Math.round((total / weight) * 10) / 10 : null
}

function googleArea(input: DiagnosisInput): AreaResult<'google'> {
  if (input.search.state !== 'ok') {
    return {
      area: {
        status: 'unknown',
        code: 'missing',
        impressions: null,
        previousImpressions: null,
        change: null,
        clicks: null,
        ctr: null,
        position: null,
        previousPosition: null,
      },
      findings: [missing('google')],
    }
  }
  const { impressions, clicks, position } = input.search.value
  // Search Console reports late: compare the 7 days it has reported, not the ones it has not yet.
  let end = impressions.length - 1
  while (end >= 0 && impressions[end] === null) end--
  const imp = rolling(impressions, end)
  const pos = rolling(position, end)
  const recent = sum(imp.recent)
  const previous = sum(imp.previous)
  const total = sum(impressions)
  const clickTotal = sum(clicks)
  const ctr = total > 0 ? clickTotal / total : null
  const recentPosition = weightedPosition(imp.recent, pos.recent)
  const previousPosition = weightedPosition(imp.previous, pos.previous)
  const base = {
    impressions: recent,
    previousImpressions: previous,
    change: change(recent, previous),
    clicks: clickTotal,
    ctr,
    position: recentPosition,
    previousPosition,
  }
  if (total === 0) return { area: { ...base, status: 'warn', code: 'not_showing' }, findings: [] }
  const findings: OverviewFinding[] = []
  const worse =
    recentPosition !== null &&
    previousPosition !== null &&
    recentPosition - previousPosition >= POSITION_WORSE_BY
  if (worse) {
    findings.push({ code: 'position_worse', previous: previousPosition, recent: recentPosition })
  }
  const lowCtr = total >= MIN_IMPRESSIONS_FOR_CTR && ctr !== null && ctr < LOW_CTR
  if (lowCtr) findings.push({ code: 'low_ctr', impressions: total, clicks: clickTotal })
  const code = worse ? 'position_worse' : lowCtr ? 'low_ctr' : 'showing'
  return { area: { ...base, status: code === 'showing' ? 'good' : 'warn', code }, findings }
}

function aiArea(input: DiagnosisInput): AreaResult<'ai'> {
  const unknown: AreaResult<'ai'> = {
    area: { status: 'unknown', code: 'missing', cited: null, asked: null, engines: [] },
    findings: [missing('ai')],
  }
  if (input.geo.state !== 'ok') return unknown
  const { engines, prompts } = input.geo.value
  const perEngine = engines.map((engine, i) => {
    const answers = prompts.map((p) => p.cited[i]).filter((c) => c !== null && c !== undefined)
    return { engine, cited: answers.filter(Boolean).length, asked: answers.length }
  })
  const cited = perEngine.reduce((a, e) => a + e.cited, 0)
  const asked = perEngine.reduce((a, e) => a + e.asked, 0)
  if (asked === 0) return unknown
  const base = { cited, asked, engines: perEngine.filter((e) => e.asked > 0) }
  return cited === 0
    ? {
        area: { ...base, status: 'bad', code: 'absent' },
        findings: [{ code: 'ai_not_cited', asked }],
      }
    : { area: { ...base, status: 'good', code: 'cited' }, findings: [] }
}

function siteArea(input: DiagnosisInput): AreaResult<'site'> {
  if (input.audit.state !== 'ok') {
    return {
      area: { status: 'unknown', code: 'missing', open: null, broken: null },
      findings: [missing('site')],
    }
  }
  const findings = input.audit.value.findings
  const open = sum(findings.map((f) => f.count))
  const broken = sum(findings.filter((f) => BROKEN_KINDS.includes(f.kind)).map((f) => f.count))
  const base = { open, broken }
  if (open === 0) return { area: { ...base, status: 'good', code: 'clean' }, findings: [] }
  return {
    area: { ...base, status: broken > 0 ? 'bad' : 'warn', code: broken > 0 ? 'broken' : 'fixes' },
    findings: [{ code: 'audit_open', count: open }],
  }
}

/** Items published in the last 7 days and in the 7 before, from the days anything went out. */
function publishedWindows(input: DiagnosisInput) {
  const w = rolling(input.days)
  const count = (days: string[]) =>
    sum(
      input.published.days
        .filter((d) => days.includes(d.day))
        .flatMap((d) => d.channels.map((c) => c.count)),
    )
  return { recent: count(w.recent), previous: count(w.previous) }
}

function needFindings(needs: OverviewNeed[]): OverviewFinding[] {
  return needs.flatMap((need): OverviewFinding[] => {
    switch (need.kind) {
      case 'failed_runs':
        return [{ code: 'failed_runs', count: need.count }]
      case 'failed_cards':
        return [{ code: 'failed_cards', count: need.count }]
      case 'chatgpt':
        return [{ code: 'agents_offline' }]
      case 'cards':
        return [{ code: 'cards_waiting', count: need.count }]
      default:
        return []
    }
  })
}

function needActions(needs: OverviewNeed[]): OverviewAction[] {
  return needs.map((need): OverviewAction => {
    switch (need.kind) {
      case 'failed_runs':
        return { kind: 'fix_failed_runs', to: '/automations', count: need.count }
      case 'failed_cards':
        return { kind: 'fix_failed_cards', to: '/queue', count: need.count }
      case 'chatgpt':
        return { kind: 'connect_chatgpt', to: '/setup' }
      case 'cards':
        return { kind: 'review_cards', to: '/queue', count: need.count }
      case 'google':
        return { kind: 'connect_google', to: '/setup', reason: need.reason }
      case 'connect':
        return { kind: 'connect_social', to: '/setup', platform: need.platform }
    }
  })
}

const rankOf = <T>(rank: readonly T[], value: T) => rank.indexOf(value)

/** The level of the whole project: broken work is critical; anything not fine asks for attention. */
function levelOf(areas: OverviewAreas, findings: OverviewFinding[]): OverviewDiagnosis['level'] {
  const codes = new Set(findings.map((f) => f.code))
  if (codes.has('failed_runs') || codes.has('failed_cards') || codes.has('agents_offline')) {
    return 'critical'
  }
  const statuses: OverviewStatus[] = Object.values(areas).map((a) => a.status)
  if (statuses.some((s) => s !== 'good') || codes.has('cards_waiting')) return 'attention'
  if (codes.has('no_publications')) return 'attention'
  return 'good'
}

export function diagnose(input: DiagnosisInput): OverviewDiagnosis {
  const visits = visitsArea(input)
  const signups = signupsArea(input, visits.area.recent ?? 0)
  const google = googleArea(input)
  const ai = aiArea(input)
  const site = siteArea(input)
  const areas: OverviewAreas = {
    visits: visits.area,
    signups: signups.area,
    google: google.area,
    ai: ai.area,
    site: site.area,
  }
  const published = publishedWindows(input)

  const findings: OverviewFinding[] = [
    ...needFindings(input.needs),
    ...visits.findings,
    ...signups.findings,
    ...google.findings,
    ...ai.findings,
    ...site.findings,
    ...(published.recent === 0
      ? [{ code: 'no_publications' as const, previous: published.previous }]
      : []),
  ]

  const actions: OverviewAction[] = [...needActions(input.needs)]
  if (published.recent === 0) {
    actions.push({ kind: 'publish', to: '/calendar', previous: published.previous })
  }
  if (input.visits.state === 'missing' && CONNECTABLE.has(input.visits.reason)) {
    actions.push({ kind: 'connect_cloudflare', to: '/setup' })
  }
  if (ai.area.code === 'absent') {
    actions.push({ kind: 'get_cited', to: '/geo', cited: 0, asked: ai.area.asked ?? 0 })
  }
  if (site.area.open) actions.push({ kind: 'fix_seo', to: '/seo', count: site.area.open })
  if (google.area.code === 'low_ctr' || google.area.code === 'position_worse') {
    actions.push({
      kind: 'improve_search',
      to: '/seo',
      impressions: sum(input.search.state === 'ok' ? input.search.value.impressions : []),
      clicks: google.area.clicks ?? 0,
    })
  }
  if (signups.area.code === 'stalled') {
    actions.push({ kind: 'check_signups', to: '/analytics', visits: visits.area.recent ?? 0 })
  }

  const headline = [...findings]
    .sort((a, b) => rankOf(FINDING_RANK, a.code) - rankOf(FINDING_RANK, b.code))
    .slice(0, MAX_HEADLINE)
  return {
    level: levelOf(areas, findings),
    headline: headline.length > 0 ? headline : [{ code: 'all_clear' }],
    areas,
    actions: actions
      .sort((a, b) => rankOf(ACTION_RANK, a.kind) - rankOf(ACTION_RANK, b.kind))
      .slice(0, MAX_ACTIONS),
  }
}
