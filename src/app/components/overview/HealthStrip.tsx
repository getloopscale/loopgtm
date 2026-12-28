import { MetaLine } from 'loopzero-ui/meta-line'
import { useMemo, type ReactNode } from 'react'

import type { OverviewArea, OverviewStatus, OverviewView } from '../../../shared/panel'
import { useCopy } from '../../lib/copy'
import { sparkOption } from './charts'
import { EChart } from './EChart'
import { engineName, MissingSource, StatusBadge, useOverviewFormat } from './shared'

const AREAS: readonly OverviewArea[] = ['visits', 'signups', 'google', 'ai', 'site']

/**
 * Five tiles on one row on a wide screen, two per row on a phone: the last one stretches over the
 * cells its row leaves empty, so the hairlines between tiles never end in a gap.
 */
const SPAN: Record<OverviewArea, string> = {
  visits: '',
  signups: '',
  google: '',
  ai: '',
  site: 'col-span-2 md:col-span-2 xl:col-span-1',
}

function Spark({
  values,
  days,
  name,
}: {
  values: (number | null)[]
  days: string[]
  name: string
}) {
  const { chart } = useOverviewFormat()
  const { t } = useCopy()
  const option = useMemo(() => sparkOption(values, days, name, chart), [values, days, name, chart])
  return <EChart option={option} label={t.overview.health.sparkline(name)} className="mt-2 h-9" />
}

function Tile({
  name,
  status,
  badge,
  children,
  area,
}: {
  name: string
  status: OverviewStatus
  badge: string
  area: OverviewArea
  children: ReactNode
}) {
  return (
    <div
      role="group"
      aria-label={name}
      data-area={area}
      className={`min-w-0 bg-card px-3 pt-3 pb-2 sm:px-4 ${SPAN[area]}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="truncate text-xs text-muted-foreground">{name}</span>
        <StatusBadge status={status} label={badge} />
      </div>
      {children}
    </div>
  )
}

function Value({ value, unit }: { value: string; unit?: string }) {
  return (
    <p className="mt-1.5 text-2xl font-semibold">
      {value}
      {unit ? (
        <span className="ml-1.5 text-sm font-medium text-muted-foreground">{unit}</span>
      ) : null}
    </p>
  )
}

/** A change as a signed percentage, coloured by whether it is good news. */
function Change({
  change,
  previous,
  extra,
}: {
  change: number | null
  previous: number | null
  extra?: string
}) {
  const { t, language } = useCopy()
  const h = t.overview.health
  if (change === null || previous === null) {
    return (
      <p className="mt-0.5 text-xs text-muted-foreground">
        <MetaLine items={[h.noCompare, extra]} />
      </p>
    )
  }
  const text = new Intl.NumberFormat(language, {
    style: 'percent',
    maximumFractionDigits: 0,
    signDisplay: 'exceptZero',
  }).format(change)
  const tone =
    change > 0 ? 'text-success' : change < 0 ? 'text-destructive' : 'text-muted-foreground'
  return (
    <p className="mt-0.5 text-xs">
      <MetaLine
        items={[
          <span key="change" className={`font-medium ${tone}`}>
            {h.change(text, previous)}
          </span>,
          extra && (
            <span key="extra" className="text-muted-foreground">
              {extra}
            </span>
          ),
        ]}
      />
    </p>
  )
}

/** The state of each area of the project: a status, the 7 day number and its 28 day trend. */
export function HealthStrip({ view }: { view: OverviewView }) {
  const { t } = useCopy()
  const o = t.overview
  const h = o.health
  const { number } = useOverviewFormat()
  const { areas } = view.diagnosis
  const names = h.names

  const tiles: Record<OverviewArea, ReactNode> = {
    visits: (
      <Tile
        key="visits"
        area="visits"
        name={names.visits}
        status={areas.visits.status}
        badge={h.codes.visits[areas.visits.code]}
      >
        {view.visits.state === 'ok' && areas.visits.recent !== null ? (
          <>
            <Value value={number(areas.visits.recent)} unit={h.inWeek} />
            <Change change={areas.visits.change} previous={areas.visits.previous} />
            <Spark values={view.visits.value.daily} days={view.days} name={names.visits} />
          </>
        ) : (
          <div className="mt-2">
            <MissingSource
              reason={view.visits.state === 'missing' ? view.visits.reason : ''}
              to="/setup"
              connect={h.connect.cloudflare}
            />
          </div>
        )}
      </Tile>
    ),
    signups: (
      <Tile
        key="signups"
        area="signups"
        name={names.signups}
        status={areas.signups.status}
        badge={h.codes.signups[areas.signups.code]}
      >
        {view.signups.state === 'ok' && areas.signups.recent !== null ? (
          <>
            <Value value={number(areas.signups.recent)} unit={h.inWeek} />
            <p className="mt-0.5 text-xs text-muted-foreground">
              {h.inMonth(areas.signups.total ?? 0)}
            </p>
            <Spark values={view.signups.value.daily} days={view.days} name={names.signups} />
          </>
        ) : (
          <div className="mt-2">
            <MissingSource
              reason={view.signups.state === 'missing' ? view.signups.reason : ''}
              to="/setup"
              connect={h.connect.cloudflare}
            />
          </div>
        )}
      </Tile>
    ),
    google: (
      <Tile
        key="google"
        area="google"
        name={names.google}
        status={areas.google.status}
        badge={h.codes.google[areas.google.code]}
      >
        {view.search.state === 'ok' && areas.google.impressions !== null ? (
          <>
            <Value value={number(areas.google.impressions)} unit={h.impressions} />
            <Change
              change={areas.google.change}
              previous={areas.google.previousImpressions}
              extra={h.clicks(areas.google.clicks ?? 0)}
            />
            <Spark values={view.search.value.impressions} days={view.days} name={names.google} />
          </>
        ) : (
          <div className="mt-2">
            <MissingSource
              reason={view.search.state === 'missing' ? view.search.reason : ''}
              to="/setup"
              connect={h.connect.google}
            />
          </div>
        )}
      </Tile>
    ),
    ai: (
      <Tile
        key="ai"
        area="ai"
        name={names.ai}
        status={areas.ai.status}
        badge={h.codes.ai[areas.ai.code]}
      >
        {areas.ai.cited !== null && areas.ai.asked !== null ? (
          <>
            <p className="mt-1.5 text-2xl font-semibold">
              {number(areas.ai.cited)}
              <span className="text-sm font-medium text-muted-foreground">
                /{number(areas.ai.asked)}
              </span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <MetaLine
                items={areas.ai.engines.map((e) => `${engineName(e.engine)} ${e.cited}/${e.asked}`)}
              />
            </p>
          </>
        ) : (
          <div className="mt-2">
            <MissingSource
              reason={view.geo.state === 'missing' ? view.geo.reason : ''}
              to="/geo"
              connect={h.connect.geo}
            />
          </div>
        )}
      </Tile>
    ),
    site: (
      <Tile
        key="site"
        area="site"
        name={names.site}
        status={areas.site.status}
        badge={h.codes.site[areas.site.code]}
      >
        {areas.site.open !== null ? (
          <>
            <Value value={number(areas.site.open)} unit={h.fixes} />
            <p className="mt-0.5 text-xs text-muted-foreground">
              {areas.site.broken ? h.broken(areas.site.broken) : areas.site.open ? '' : h.noneOpen}
            </p>
          </>
        ) : (
          <div className="mt-2">
            <MissingSource
              reason={view.audit.state === 'missing' ? view.audit.reason : ''}
              to="/seo"
              connect={h.connect.audit}
            />
          </div>
        )}
      </Tile>
    ),
  }

  return (
    <section
      aria-label={h.label}
      className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-3 xl:grid-cols-5"
    >
      {AREAS.map((area) => tiles[area])}
    </section>
  )
}
