import { Activity, Bot, ChartLine, Check, Minus, Search, SearchCheck, Send, X } from 'lucide-react'
import { useMemo } from 'react'

import type { OverviewActivity, OverviewChannelCount, OverviewView } from '../../../shared/panel'
import { useCopy } from '../../lib/copy'
import type { Copy } from '../../lib/copy/en'
import { Quiet, Row, Rows, Surface, TONE_DOT, type Tone } from '../ui/Surface'
import {
  CHANNEL_ORDER,
  findingsOption,
  firstShownIndex,
  impressionsOption,
  positionOption,
  publicationsOption,
  visitsOption,
} from './charts'
import { EChart } from './EChart'
import { DataTable, engineName, MissingSource, More, useOverviewFormat } from './shared'

type T = Copy

/** "2 Blog, 1 X": what went out on a day or in a week, by channel in the charts' order. */
function channelsLine(channels: OverviewChannelCount[], t: T): string {
  return [...channels]
    .sort((a, b) => order(a.channel) - order(b.channel))
    .map((c) => `${c.count} ${t.channels[c.channel] ?? c.channel}`)
    .join(', ')
}

const order = (channel: string) => {
  const i = CHANNEL_ORDER.findIndex((c) => c === channel)
  return i < 0 ? CHANNEL_ORDER.length : i
}

/** Visits per day over the 28 days, a dot on each day something went out. */
export function VisitsPanel({ view }: { view: OverviewView }) {
  const { t } = useCopy()
  const o = t.overview
  const { chart, day, number } = useOverviewFormat()
  const published = useMemo(
    () => new Map(view.published.days.map((d) => [d.day, channelsLine(d.channels, t)])),
    [view.published.days, t],
  )
  const visits = view.visits.state === 'ok' ? view.visits.value.daily : null
  const option = useMemo(
    () =>
      visits
        ? visitsOption({
            days: view.days,
            visits,
            published,
            labels: { visits: o.visits.visits, published: o.visits.published },
            text: chart,
          })
        : null,
    [visits, view.days, published, o, chart],
  )
  const signups = view.signups.state === 'ok' ? view.signups.value.daily : null
  return (
    <Surface
      title={o.visits.heading}
      icon={ChartLine}
      action={<More to="/analytics">{o.visits.more}</More>}
    >
      {!visits || !option ? (
        <div className="px-4 py-3">
          <MissingSource
            reason={view.visits.state === 'missing' ? view.visits.reason : ''}
            to="/setup"
            connect={o.health.connect.cloudflare}
          />
        </div>
      ) : visits.every((v) => v === 0) ? (
        <Quiet>{o.visits.none}</Quiet>
      ) : (
        <>
          <p className="px-4 pt-3 text-xs text-muted-foreground">{o.visits.lede}</p>
          <div className="px-2">
            <EChart option={option} label={o.visits.heading} className="h-64" />
          </div>
          <DataTable
            caption={o.visits.heading}
            columns={[
              o.table.day,
              o.visits.visits,
              ...(signups ? [o.visits.signups] : []),
              o.visits.published,
            ]}
            rows={view.days.map((d, i) => [
              day(d),
              number(visits[i] ?? 0),
              ...(signups ? [number(signups[i] ?? 0)] : []),
              published.get(d) ?? '',
            ])}
          />
        </>
      )}
    </Surface>
  )
}

/** Google impressions per day, and the average position on a chart of its own. */
export function GooglePanel({ view }: { view: OverviewView }) {
  const { t } = useCopy()
  const o = t.overview
  const { chart, day, number } = useOverviewFormat()
  const search = view.search.state === 'ok' ? view.search.value : null
  const options = useMemo(() => {
    if (!search) return null
    const start = firstShownIndex(search.impressions)
    return {
      impressions: impressionsOption({
        days: view.days,
        impressions: search.impressions,
        clicks: search.clicks,
        start,
        labels: {
          impressions: o.google.impressions,
          clicks: o.google.clicks,
          notReported: o.google.notReported,
        },
        text: chart,
      }),
      position: positionOption({
        days: view.days,
        position: search.position,
        start,
        label: o.google.positionShort,
        text: chart,
      }),
    }
  }, [search, view.days, o, chart])
  return (
    <Surface
      title={o.google.heading}
      icon={Search}
      action={<More to="/analytics">{o.google.more}</More>}
    >
      {!search || !options ? (
        <div className="px-4 py-3">
          <MissingSource
            reason={view.search.state === 'missing' ? view.search.reason : ''}
            to="/setup"
            connect={o.health.connect.google}
          />
        </div>
      ) : (
        <>
          <div className="px-2 pt-2">
            <EChart option={options.impressions} label={o.google.heading} className="h-48" />
          </div>
          <p className="px-4 pt-1 text-xs font-medium text-muted-foreground">{o.google.position}</p>
          <div className="px-2">
            <EChart option={options.position} label={o.google.position} className="h-32" />
          </div>
          <DataTable
            caption={o.google.heading}
            columns={[o.table.day, o.google.impressions, o.google.clicks, o.google.positionShort]}
            rows={view.days.map((d, i) => {
              const shown = (v: number | null | undefined) =>
                v === null || v === undefined ? '–' : number(v)
              return [
                day(d),
                shown(search.impressions[i]),
                shown(search.clicks[i]),
                shown(search.position[i]),
              ]
            })}
          />
        </>
      )}
    </Surface>
  )
}

const CELL = {
  yes: { icon: Check, className: 'bg-success/10 text-success' },
  no: { icon: X, className: 'bg-destructive/10 text-destructive' },
  none: { icon: Minus, className: 'bg-muted text-muted-foreground' },
}

/** Each assistant's latest answer to each question, cited or not, the question on hover. */
export function AiPanel({ view }: { view: OverviewView }) {
  const { t } = useCopy()
  const o = t.overview
  const geo = view.geo.state === 'ok' ? view.geo.value : null
  return (
    <Surface title={o.ai.heading} icon={Bot} action={<More to="/geo">{o.ai.more}</More>}>
      {!geo ? (
        <div className="px-4 py-3">
          <MissingSource
            reason={view.geo.state === 'missing' ? view.geo.reason : ''}
            to="/geo"
            connect={o.health.connect.geo}
          />
        </div>
      ) : (
        <>
          <p className="px-4 pt-3 text-xs text-muted-foreground">{o.ai.lede(geo.prompts.length)}</p>
          <div className="overflow-x-auto px-4 pt-1 pb-3">
            <table className="w-full border-separate border-spacing-1 text-xs">
              <caption className="sr-only">{o.ai.heading}</caption>
              <thead>
                <tr>
                  <td />
                  {geo.prompts.map((p, i) => (
                    <th
                      key={p.id}
                      scope="col"
                      title={p.prompt}
                      className="min-w-9 font-normal text-muted-foreground"
                    >
                      <span aria-hidden>{o.ai.question(i + 1)}</span>
                      <span className="sr-only">{p.prompt}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {geo.engines.map((engine, e) => (
                  <tr key={engine}>
                    <th scope="row" className="pr-2 text-left font-normal whitespace-nowrap">
                      {engineName(engine)}
                    </th>
                    {geo.prompts.map((p, i) => {
                      const cited = p.cited[e]
                      const cell = cited === true ? CELL.yes : cited === false ? CELL.no : CELL.none
                      const word =
                        cited === true ? o.ai.cited : cited === false ? o.ai.notCited : o.ai.unknown
                      const Icon = cell.icon
                      return (
                        <td
                          key={p.id}
                          data-cited={
                            cited === null || cited === undefined ? 'none' : String(cited)
                          }
                          title={`${engineName(engine)}, ${o.ai.question(i + 1)}: ${p.prompt}\n${word}`}
                          className={`h-7 rounded-md text-center ${cell.className}`}
                        >
                          <Icon aria-hidden className="mx-auto size-3.5" />
                          <span className="sr-only">{word}</span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {[CELL.yes, CELL.no, CELL.none].map((cell, i) => {
                const Icon = cell.icon
                return (
                  <span key={i} className="inline-flex items-center gap-1">
                    <span className={`grid size-4 place-items-center rounded ${cell.className}`}>
                      <Icon aria-hidden className="size-3" />
                    </span>
                    {[o.ai.cited, o.ai.notCited, o.ai.unknown][i]}
                  </span>
                )
              })}
            </p>
          </div>
          <details className="border-t border-border">
            <summary className="cursor-pointer px-4 py-2 text-xs text-muted-foreground hover:text-foreground">
              {o.ai.questions}
            </summary>
            <ol className="space-y-1 px-4 pb-3 text-xs">
              {geo.prompts.map((p, i) => (
                <li key={p.id}>
                  <span className="font-mono text-muted-foreground">{o.ai.question(i + 1)}</span>{' '}
                  {p.prompt}
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
    </Surface>
  )
}

/** The open findings of the latest audit by kind, each named and counted. */
export function SitePanel({ view }: { view: OverviewView }) {
  const { t } = useCopy()
  const o = t.overview
  const { chart, number } = useOverviewFormat()
  const findings = view.audit.state === 'ok' ? view.audit.value.findings : null
  const rows = useMemo(
    () =>
      (findings ?? []).map((f) => ({ label: t.findingKinds[f.kind] ?? f.kind, count: f.count })),
    [findings, t],
  )
  const option = useMemo(() => findingsOption({ rows, text: chart }), [rows, chart])
  const open = rows.reduce((sum, r) => sum + r.count, 0)
  return (
    <Surface
      title={o.site.heading}
      icon={SearchCheck}
      count={findings ? open : undefined}
      action={<More to="/seo">{o.site.more}</More>}
    >
      {!findings ? (
        <div className="px-4 py-3">
          <MissingSource
            reason={view.audit.state === 'missing' ? view.audit.reason : ''}
            to="/seo"
            connect={o.health.connect.audit}
          />
        </div>
      ) : rows.length === 0 ? (
        <Quiet>{o.site.none}</Quiet>
      ) : (
        <>
          <div className="px-2 py-2" style={{ height: rows.length * 34 + 16 }}>
            <EChart option={option} label={o.site.heading} className="h-full" />
          </div>
          <DataTable
            caption={o.site.heading}
            columns={[o.site.kind, o.site.count]}
            rows={rows.map((r) => [r.label, number(r.count)])}
          />
        </>
      )}
    </Surface>
  )
}

/** What went out per week, a segment per channel, the weeks that touch the 28 days. */
export function PublicationsPanel({ view }: { view: OverviewView }) {
  const { t } = useCopy()
  const o = t.overview
  const { chart, day, number } = useOverviewFormat()
  const weeks = useMemo(
    () =>
      view.published.weeks.map((w) => {
        const counts: Record<string, number> = {}
        for (const c of w.channels) {
          const key = order(c.channel) < CHANNEL_ORDER.length ? c.channel : 'other'
          counts[key] = (counts[key] ?? 0) + c.count
        }
        return { week: w.week, counts }
      }),
    [view.published.weeks],
  )
  const channels = useMemo(() => {
    const keys: string[] = [...CHANNEL_ORDER]
    if (weeks.some((w) => w.counts.other)) keys.push('other')
    return keys.map((key) => ({
      key,
      name: key === 'other' ? o.published.other : (t.channels[key] ?? key),
    }))
  }, [weeks, o, t])
  const option = useMemo(
    () => publicationsOption({ weeks, channels, text: chart }),
    [weeks, channels, chart],
  )
  return (
    <Surface
      title={o.published.heading}
      icon={Send}
      action={<More to="/calendar">{o.published.more}</More>}
    >
      <div className="px-2 pt-2">
        <EChart option={option} label={o.published.heading} className="h-56" />
      </div>
      <DataTable
        caption={o.published.heading}
        columns={[o.published.week, ...channels.map((c) => c.name), o.published.total]}
        rows={weeks.map((w) => [
          day(w.week),
          ...channels.map((c) => number(w.counts[c.key] ?? 0)),
          number(Object.values(w.counts).reduce((a, b) => a + b, 0)),
        ])}
      />
    </Surface>
  )
}

const STATE_TONE: Record<OverviewActivity['state'], Tone> = {
  queued: 'neutral',
  running: 'primary',
  done: 'success',
  failed: 'destructive',
}

const ACTIVITY_TO: Record<OverviewActivity['source'], string> = {
  automation: '/automations',
  routine: '/bots',
  crawl: '/projects',
  audit: '/seo',
  draft: '/queue',
}

/** What a line of activity was about, in words: its subject and, for a card, its channel. */
function activityText(a: OverviewActivity, t: T): string {
  const o = t.overview.team
  switch (a.source) {
    case 'crawl':
      return o.crawl(Number(a.subject ?? 0))
    case 'audit':
      return o.audit(Number(a.subject ?? 0))
    default: {
      const channel = a.channel ? (t.channels[a.channel] ?? a.channel) : null
      return [a.subject, channel].filter(Boolean).join(', ')
    }
  }
}

function useAgo() {
  const { language } = useCopy()
  return useMemo(() => {
    const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto', style: 'narrow' })
    return (iso: string) => {
      const minutes = Math.round((Date.parse(iso) - Date.now()) / 60_000)
      if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
      const hours = Math.round(minutes / 60)
      if (Math.abs(hours) < 24) return relative.format(hours, 'hour')
      return relative.format(Math.round(hours / 24), 'day')
    }
  }, [language])
}

/** The latest of what the agents did, newest first, each a way to where it lives. */
export function TeamPanel({ activity }: { activity: OverviewActivity[] }) {
  const { t } = useCopy()
  const o = t.overview.team
  const ago = useAgo()
  return (
    <Surface title={o.heading} icon={Activity} action={<More to="/automations">{o.more}</More>}>
      {activity.length === 0 ? (
        <Quiet>{o.none}</Quiet>
      ) : (
        <Rows label={o.heading}>
          {activity.map((a) => (
            <Row
              key={`${a.source}-${a.id}`}
              to={ACTIVITY_TO[a.source]}
              lead={
                <span
                  aria-hidden
                  className={`size-2.5 shrink-0 rounded-full ${TONE_DOT[STATE_TONE[a.state]]} ${a.state === 'running' ? 'animate-pulse' : ''}`}
                />
              }
              title={
                a.source === 'automation' || a.source === 'routine'
                  ? a.who
                  : (o.who[a.source] ?? a.who)
              }
              detail={
                <span className="line-clamp-1 whitespace-normal text-muted-foreground">
                  {[activityText(a, t), a.state !== 'done' && o.state[a.state]]
                    .filter(Boolean)
                    .join(', ')}
                  {a.error ? <span className="ml-3 text-destructive">{a.error}</span> : null}
                </span>
              }
              trail={<span className="font-mono text-[11px]">{ago(a.at)}</span>}
            />
          ))}
        </Rows>
      )}
    </Surface>
  )
}
