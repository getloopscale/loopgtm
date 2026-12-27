/**
 * The overview, the root of the panel: a diagnosis the moment the owner lands, with the three
 * things that matter most; the health of each area; and the last 28 days per day, for visits,
 * Google, AI answers, site health and publishing. Every block leads to the page with the detail.
 */
import { Alert, Button } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { MessageSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import type { OverviewView } from '../shared/panel'
import { isWeekActive } from '../shared/week'
import { Diagnosis } from './components/overview/Diagnosis'
import { HealthStrip } from './components/overview/HealthStrip'
import {
  AiPanel,
  GooglePanel,
  PublicationsPanel,
  SitePanel,
  TeamPanel,
  VisitsPanel,
} from './components/overview/Panels'
import { useOverviewFormat } from './components/overview/shared'
import { ProjectScope } from './components/ProjectScope'
import { RunWeek } from './components/RunWeek'
import { PageHeader, Quiet, STACK } from './components/ui/Surface'
import { useWeek } from './hooks/use-week'
import { useCopy } from './lib/copy'
import { useResource } from './lib/live'
import { CHAT_PATH } from './lib/paths'

/** A finished week stays on the page this long, so the owner sees what it produced. */
const WEEK_SHOWN_AFTER_MS = 15 * 60_000

/** The relative time a date was, in the owner's language. */
function useAgo() {
  const { language } = useCopy()
  const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
  return (iso: string) => {
    const minutes = Math.round((Date.parse(iso) - Date.now()) / 60_000)
    if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
    const hours = Math.round(minutes / 60)
    if (Math.abs(hours) < 24) return relative.format(hours, 'hour')
    return relative.format(Math.round(hours / 24), 'day')
  }
}

/** Which days the numbers compare, and when they were read, so a stale page is never taken for a live one. */
function Window({ view }: { view: OverviewView }) {
  const { t } = useCopy()
  const { day } = useOverviewFormat()
  const ago = useAgo()
  const from = view.days.at(-7)
  const to = view.days.at(-1)
  return (
    <p className="text-xs text-muted-foreground">
      <MetaLine
        items={[
          from && to && t.overview.range(day(from), day(to)),
          t.overview.updated(ago(view.generatedAt)),
        ]}
      />
    </p>
  )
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
      <Window view={data} />
      <Diagnosis diagnosis={data.diagnosis} />
      <HealthStrip view={data} />
      <VisitsPanel view={data} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0">
          <GooglePanel view={data} />
        </div>
        <div className={`min-w-0 ${STACK}`}>
          <AiPanel view={data} />
          <SitePanel view={data} />
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="min-w-0">
          <PublicationsPanel view={data} />
        </div>
        <div className="min-w-0">
          <TeamPanel activity={data.activity} />
        </div>
      </div>
    </div>
  )
}

/**
 * The "Run the week" progress, only while the team works or just after it finished: the button to
 * start it lives in the diagnosis, as the action to publish again.
 */
function WeekProgress({ projectId }: { projectId: string }) {
  const { follow, run, projectId: followed } = useWeek()
  useEffect(() => follow(projectId), [follow, projectId])
  const [now, setNow] = useState(() => Date.now())
  const mine = followed === projectId ? run : undefined
  const active = mine ? isWeekActive(mine.state) : false
  const finishedAt = mine?.finishedAt ? Date.parse(mine.finishedAt) : null
  const recent = finishedAt !== null && now - finishedAt < WEEK_SHOWN_AFTER_MS
  useEffect(() => {
    if (!recent || finishedAt === null) return
    // Hide the panel when its time is up, without waiting for another read.
    const timer = setTimeout(() => setNow(Date.now()), finishedAt + WEEK_SHOWN_AFTER_MS - now)
    return () => clearTimeout(timer)
  }, [recent, finishedAt, now])
  if (!active && !recent) return null
  return <RunWeek projectId={projectId} />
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
            <WeekProgress projectId={project.id} />
            <ProjectOverview key={project.id} projectId={project.id} />
          </>
        )}
      </ProjectScope>
    </div>
  )
}
