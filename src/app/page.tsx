/**
 * The overview, the root of the panel: what waits for the owner, what the agents did and are doing,
 * the last full week's numbers next to the week before, the posts about to go out, and how SEO and
 * the AI assistants stand. Each block leads to the page with the detail. The order follows the
 * home screens of Linear, Vercel, Ahrefs and Semrush: what needs you first, then state, then numbers.
 */
import { Alert, Button } from '@getloopscale/ui'
import {
  Activity,
  CalendarClock,
  ChartLine,
  CircleCheck,
  MessageSquare,
  SearchCheck,
  TriangleAlert,
} from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router'

import type { OverviewActivity, OverviewMetric, OverviewNeed, OverviewView } from '../shared/panel'
import { ProjectScope } from './components/ProjectScope'
import { RunWeek } from './components/RunWeek'
import { useWeek } from './hooks/use-week'
import {
  PageHeader,
  Quiet,
  Row,
  Rows,
  STACK,
  Surface,
  TONE_DOT,
  type Tone,
} from './components/ui/Surface'
import { useCopy } from './lib/copy'
import type { Copy } from './lib/copy/en'
import { useResource } from './lib/live'
import { CHAT_PATH } from './lib/paths'

type O = Copy['overview']

const NEED_TO: Record<OverviewNeed['kind'], string> = {
  cards: '/queue',
  failed_cards: '/queue',
  failed_runs: '/automations',
  chatgpt: '/setup',
  connect: '/setup',
  google: '/setup',
}

const ACTIVITY_TO: Record<OverviewActivity['source'], string> = {
  automation: '/automations',
  routine: '/bots',
  crawl: '/projects',
  audit: '/seo',
  draft: '/queue',
}

const STATE_TONE: Record<OverviewActivity['state'], Tone> = {
  queued: 'neutral',
  running: 'primary',
  done: 'success',
  failed: 'destructive',
}

const ENGINES: Record<string, string> = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  perplexity: 'Perplexity',
}

function Dot({ tone, pulse = false }: { tone: Tone; pulse?: boolean }) {
  return (
    <span
      aria-hidden
      className={`size-2.5 shrink-0 rounded-full ${TONE_DOT[tone]} ${pulse ? 'animate-pulse' : ''}`}
    />
  )
}

function useWhen() {
  const { language } = useCopy()
  const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
  const day = new Intl.DateTimeFormat(language, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
  return {
    ago(iso: string) {
      const minutes = Math.round((Date.parse(iso) - Date.now()) / 60_000)
      if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
      const hours = Math.round(minutes / 60)
      if (Math.abs(hours) < 24) return relative.format(hours, 'hour')
      return relative.format(Math.round(hours / 24), 'day')
    },
    at: (iso: string) => day.format(new Date(iso)),
  }
}

function needText(need: OverviewNeed, o: O): string {
  switch (need.kind) {
    case 'cards':
      return o.needs.cards(need.count)
    case 'failed_cards':
      return o.needs.failedCards(need.count)
    case 'failed_runs':
      return o.needs.failedRuns(need.count)
    case 'chatgpt':
      return o.needs.chatgpt
    case 'connect':
      return o.needs.connect(need.platform === 'x' ? 'X' : 'LinkedIn')
    case 'google':
      return o.needs.google[need.reason]
  }
}

function Needs({ needs, o }: { needs: OverviewNeed[]; o: O }) {
  return (
    <Surface title={o.needs.heading} icon={TriangleAlert} count={needs.length || undefined}>
      {needs.length === 0 ? (
        <div className="flex items-center gap-2 px-4 py-3 text-sm">
          <CircleCheck aria-hidden className="size-4 text-success" />
          <span className="font-medium">{o.needs.none}</span>
          <span className="text-muted-foreground">{o.needs.noneDetail}</span>
        </div>
      ) : (
        <Rows label={o.needs.heading}>
          {needs.map((need, index) => (
            <Row
              key={index}
              to={NEED_TO[need.kind]}
              lead={
                <Dot
                  tone={
                    need.kind === 'failed_cards' || need.kind === 'failed_runs'
                      ? 'destructive'
                      : 'warning'
                  }
                />
              }
              title={needText(need, o)}
              trail={<span className="text-primary">{o.needs.act[need.kind]}</span>}
            />
          ))}
        </Rows>
      )}
    </Surface>
  )
}

/** What a line of activity was about, in words: its subject and, for a card, the channel it is for. */
function activityText(a: OverviewActivity, t: Copy): string {
  const o = t.overview
  switch (a.source) {
    case 'crawl':
      return o.agents.crawl(Number(a.subject ?? 0))
    case 'audit':
      return o.agents.audit(Number(a.subject ?? 0))
    default: {
      const channel = a.channel ? (t.channels[a.channel] ?? a.channel) : null
      return [a.subject, channel].filter(Boolean).join(' · ')
    }
  }
}

function Agents({ activity }: { activity: OverviewActivity[] }) {
  const { t } = useCopy()
  const o = t.overview
  const when = useWhen()
  return (
    <Surface title={o.agents.heading} icon={Activity} lede={o.agents.lede}>
      {activity.length === 0 ? (
        <Quiet>{o.agents.none}</Quiet>
      ) : (
        <Rows label={o.agents.heading}>
          {activity.map((a) => (
            <Row
              key={`${a.source}-${a.id}`}
              to={ACTIVITY_TO[a.source]}
              lead={<Dot tone={STATE_TONE[a.state]} pulse={a.state === 'running'} />}
              title={o.agents.who[a.source] ?? a.who}
              detail={
                <span className="line-clamp-1 whitespace-normal">
                  {a.source === 'automation' || a.source === 'routine' ? (
                    <span className="font-medium">{a.who} · </span>
                  ) : null}
                  {activityText(a, t)}
                  {a.error ? <span className="text-destructive"> · {a.error}</span> : null}
                </span>
              }
              trail={
                <span className="flex flex-col items-end gap-0.5">
                  <span>{o.agents.state[a.state]}</span>
                  <span className="font-mono text-[11px]">{when.ago(a.at)}</span>
                </span>
              }
            />
          ))}
        </Rows>
      )}
    </Surface>
  )
}

function Spark({ series }: { series: number[] }) {
  if (series.length < 2) return null
  const max = Math.max(...series)
  const min = Math.min(...series)
  const span = max - min || 1
  const points = series
    .map((v, i) => `${(i / (series.length - 1)) * 100},${28 - ((v - min) / span) * 24}`)
    .join(' ')
  return (
    <svg aria-hidden viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-2 h-8 w-full">
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        className="text-primary"
      />
    </svg>
  )
}

/** The change against the week before: a percentage, or the difference for a position. */
function Change({
  metric,
  lowerIsBetter = false,
}: {
  metric: OverviewMetric
  lowerIsBetter?: boolean
}) {
  const { t, language } = useCopy()
  const { current, previous } = metric
  if (current === null) return null
  if (previous === null) {
    return <span className="text-xs text-muted-foreground">{t.overview.week.noPrevious}</span>
  }
  const diff = current - previous
  const trend = diff === 0 ? 'same' : diff < 0 === lowerIsBetter ? 'better' : 'worse'
  const number = new Intl.NumberFormat(language, {
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  })
  const text = lowerIsBetter
    ? number.format(Math.round(diff * 10) / 10)
    : previous === 0
      ? number.format(diff)
      : `${number.format(Math.round((diff / previous) * 100))}%`
  const tone =
    trend === 'better'
      ? 'text-success'
      : trend === 'worse'
        ? 'text-destructive'
        : 'text-muted-foreground'
  return (
    <span data-trend={trend} className={`text-xs font-medium ${tone}`}>
      {diff === 0 ? '=' : text}
    </span>
  )
}

function Kpi({
  name,
  metric,
  lowerIsBetter,
  format,
}: {
  name: string
  metric: OverviewMetric
  lowerIsBetter?: boolean
  format?: (n: number) => string
}) {
  const { language } = useCopy()
  const show = format ?? ((n: number) => new Intl.NumberFormat(language).format(n))
  return (
    <div role="group" aria-label={name} className="min-w-0 px-4 py-3">
      <div className="text-xs text-muted-foreground">{name}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="font-mono text-xl font-semibold tabular-nums">
          {metric.current === null ? '·' : show(metric.current)}
        </span>
        <Change metric={metric} lowerIsBetter={lowerIsBetter} />
      </div>
      <Spark series={metric.series} />
    </div>
  )
}

function Missing({
  name,
  source,
  reason,
  o,
}: {
  name: string
  source: 'cloudflare' | 'google'
  reason: string
  o: O
}) {
  const connect =
    reason === 'not_connected' || reason === 'not_configured' || reason === 'no_property'
  return (
    <div role="group" aria-label={name} className="min-w-0 px-4 py-3">
      <div className="text-xs text-muted-foreground">{name}</div>
      {connect ? (
        <Link
          to="/setup"
          className="mt-1 inline-block text-sm text-primary underline-offset-2 hover:underline"
        >
          {o.week.connect[source]}
        </Link>
      ) : (
        <p className="mt-1 text-xs text-destructive">{reason}</p>
      )}
    </div>
  )
}

/** On a wide screen every number of the week sits on one row. */
const WIDE_COLUMNS: Record<number, string> = {
  3: 'xl:grid-cols-3',
  4: 'xl:grid-cols-4',
  5: 'xl:grid-cols-5',
}

/**
 * The last number stretches over the cells its row leaves empty, in two columns on a phone and three
 * on a tablet, so the hairlines between the numbers never end in a gap.
 */
function lastSpan(index: number, count: number): string {
  if (index !== count - 1) return ''
  const phone = count % 2 === 1 ? 'col-span-2' : ''
  const tablet = { 0: 'md:col-span-1', 1: 'md:col-span-3', 2: 'md:col-span-2' }[count % 3]
  return `${phone} ${tablet} xl:col-span-1`
}

function Week({ view, o }: { view: OverviewView; o: O }) {
  const { language } = useCopy()
  const cited = view.geo.reduce((sum, g) => sum + g.cited, 0)
  const asked = view.geo.reduce((sum, g) => sum + g.asked, 0)
  const from = new Date(`${view.week}T00:00:00Z`)
  const to = new Date(from.getTime() + 6 * 86_400_000)
  const range = new Intl.DateTimeFormat(language, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
  const cells: ReactNode[] =
    view.traffic.state === 'ok'
      ? [
          <Kpi key="v" name={o.week.visits} metric={view.traffic.value.visits} />,
          <Kpi key="s" name={o.week.signups} metric={view.traffic.value.signups} />,
        ]
      : [
          <Missing
            key="v"
            name={o.week.visits}
            source="cloudflare"
            reason={view.traffic.reason}
            o={o}
          />,
        ]
  if (view.search.state === 'ok') {
    cells.push(
      <Kpi key="c" name={o.week.clicks} metric={view.search.value.clicks} />,
      <Kpi
        key="p"
        name={o.week.position}
        metric={view.search.value.position}
        lowerIsBetter
        format={(n) => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(n)}
      />,
    )
  } else {
    cells.push(
      <Missing key="c" name={o.week.clicks} source="google" reason={view.search.reason} o={o} />,
    )
  }
  cells.push(
    <div key="g" role="group" aria-label={o.week.ai} className="min-w-0 px-4 py-3">
      <div className="text-xs text-muted-foreground">{o.week.ai}</div>
      <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
        {asked ? `${cited}/${asked}` : '·'}
      </div>
      <div className="mt-2 text-xs text-muted-foreground">{o.week.aiNote}</div>
    </div>,
  )
  return (
    <Surface
      title={o.week.heading}
      icon={ChartLine}
      lede={o.week.lede(range.format(from), range.format(to))}
      action={
        <Link to="/analytics" className="text-xs text-primary underline-offset-2 hover:underline">
          {o.week.more}
        </Link>
      }
    >
      <div
        className={`grid grid-cols-2 gap-px bg-border md:grid-cols-3 ${WIDE_COLUMNS[cells.length]}`}
      >
        {cells.map((cell, index) => (
          <div key={index} className={`min-w-0 bg-card ${lastSpan(index, cells.length)}`}>
            {cell}
          </div>
        ))}
      </div>
    </Surface>
  )
}

function Upcoming({ view, o }: { view: OverviewView; o: O }) {
  const when = useWhen()
  return (
    <Surface
      title={o.posts.heading}
      icon={CalendarClock}
      action={
        <Link to="/calendar" className="text-xs text-primary underline-offset-2 hover:underline">
          {o.posts.more}
        </Link>
      }
    >
      {view.upcoming.length === 0 ? (
        <Quiet>{o.posts.none}</Quiet>
      ) : (
        <Rows label={o.posts.heading}>
          {view.upcoming.map((post) => {
            const waits = post.status === 'draft' || post.status === 'needs_check'
            return (
              <Row
                key={post.id}
                to={waits ? '/queue' : '/calendar'}
                lead={<Dot tone={waits ? 'warning' : 'success'} />}
                title={post.title ?? post.channel}
                meta={`${when.at(post.at)} · ${post.channel}`}
                trail={waits ? o.posts.waits : o.posts.ready}
              />
            )
          })}
        </Rows>
      )}
    </Surface>
  )
}

function SeoAndAi({ view, o }: { view: OverviewView; o: O }) {
  const k = view.keywords
  return (
    <Surface title={o.seo.heading} icon={SearchCheck}>
      <Rows label={o.seo.heading}>
        <Row
          to="/seo"
          lead={
            <Dot tone={!view.audit ? 'neutral' : view.audit.findings ? 'warning' : 'success'} />
          }
          title={o.seo.audit}
          trail={view.audit ? o.seo.findings(view.audit.findings) : o.seo.noAudit}
        />
        <Row
          to="/seo"
          lead={<Dot tone={k.down > k.up ? 'destructive' : k.up ? 'success' : 'neutral'} />}
          title={o.seo.keywords}
          trail={
            k.tracked === 0 ? (
              o.seo.noKeywords
            ) : k.up === 0 && k.down === 0 ? (
              o.seo.steady
            ) : (
              <span>
                <span className="text-success">{o.seo.up(k.up)}</span>
                {' · '}
                <span className="text-destructive">{o.seo.down(k.down)}</span>
              </span>
            )
          }
        />
        {view.geo.length === 0 ? (
          <Row to="/geo" lead={<Dot tone="neutral" />} title={o.seo.ai} trail={o.seo.noGeo} />
        ) : (
          view.geo.map((g) => (
            <Row
              key={g.engine}
              to="/geo"
              lead={<Dot tone={g.cited ? 'success' : 'destructive'} />}
              title={ENGINES[g.engine] ?? g.engine}
              trail={o.seo.cited(g.cited, g.asked)}
            />
          ))
        )}
      </Rows>
    </Surface>
  )
}

/** When the numbers on the page were read, so a stale page is never taken for a live one. */
function Updated({ at }: { at: string }) {
  const { t } = useCopy()
  const when = useWhen()
  return <p className="text-xs text-muted-foreground">{t.overview.updated(when.ago(at))}</p>
}

function ProjectOverview({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const o = t.overview
  const view = useResource<OverviewView>(`/api/projects/${projectId}/overview`, { everyMs: 60_000 })
  if (view.error && !view.data) {
    return <Alert intent="destructive" title={o.loadError} description={view.error} />
  }
  if (!view.data) return <Quiet role="status">{o.loading}</Quiet>
  const data = view.data
  return (
    <div className={STACK}>
      <Updated at={data.generatedAt} />
      <Needs needs={data.needs} o={o} />
      <Agents activity={data.activity} />
      <Week view={data} o={o} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Upcoming view={data} o={o} />
        <SeoAndAi view={data} o={o} />
      </div>
    </div>
  )
}

/** Points the shared "Run the week" read at the project the Overview shows. */
function FollowWeek({ projectId }: { projectId: string }) {
  const { follow } = useWeek()
  useEffect(() => follow(projectId), [follow, projectId])
  return null
}

export default function OverviewPage() {
  const { t } = useCopy()
  const o = t.overview
  return (
    <div className={STACK}>
      <PageHeader
        title={o.heading}
        lede={o.lede}
        actions={
          <Button asChild size="sm" variant="secondary">
            <Link to={CHAT_PATH}>
              <MessageSquare aria-hidden className="size-4" />
              {o.openChat}
            </Link>
          </Button>
        }
      />
      <ProjectScope label={o.heading} empty={o.noProject}>
        {({ project, choice }) => (
          <>
            {choice}
            <FollowWeek projectId={project.id} />
            <RunWeek projectId={project.id} />
            <ProjectOverview key={project.id} projectId={project.id} />
          </>
        )}
      </ProjectScope>
    </div>
  )
}
