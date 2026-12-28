import { Alert, Table } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { ChartLine, Link2, Search } from 'lucide-react'
import { Link } from 'react-router'

import type { AnalyticsView, AnalyticsWeekView, PublishedWeekView } from '../../shared/panel'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, STACK, Surface } from '../components/ui/Surface'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

import { MarketingMix } from './MarketingMix'
import { GitHubRepos } from './GitHubRepos'
import { PostMetrics } from './PostMetrics'

/** How many weeks the page shows, counting the current one. */
const WEEKS = 8

/** The sources of a week, the biggest first: `x 2`, `direct 1`. */
function sources(bySource: Record<string, number>): string[] {
  return Object.entries(bySource)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([source, n]) => `${source} ${n}`)
}

function percent(rate: number | null): string {
  return rate === null ? '' : `${(rate * 100).toFixed(2)}%`
}

function WeekRow({ week, published }: { week: AnalyticsWeekView; published: PublishedWeekView[] }) {
  const { t } = useCopy()
  const out = published
    .filter((p) => p.week === week.week)
    .map((p) => `${p.agent} on ${p.channel}: ${p.published}`)
  return (
    <Table.Row>
      <Table.Cell className="font-mono">{week.week}</Table.Cell>
      <Table.Cell align="right" numeric>
        {week.visits ?? t.analytics.notKept}
      </Table.Cell>
      <Table.Cell align="right" numeric>
        {week.pageViews ?? t.analytics.notKept}
      </Table.Cell>
      <Table.Cell align="right" numeric>
        {week.signups ?? t.analytics.notConnected}
      </Table.Cell>
      <Table.Cell align="right" numeric>
        {percent(week.conversion)}
      </Table.Cell>
      <Table.Cell>
        <MetaLine items={sources(week.bySource)} />
      </Table.Cell>
      <Table.Cell>{out.length > 0 ? <MetaLine items={out} /> : t.analytics.nothing}</Table.Cell>
    </Table.Row>
  )
}

function Traffic({ view }: { view: AnalyticsView }) {
  const { t } = useCopy()
  const { cloudflare } = view
  if (cloudflare.state === 'not_configured') {
    return (
      <Alert
        intent="info"
        title={t.analytics.notConfigured}
        description={t.analytics.missing(cloudflare.missing.join(', '))}
      />
    )
  }
  if (cloudflare.state === 'failed') {
    return <Alert intent="destructive" title={t.analytics.failed} description={cloudflare.error} />
  }
  if (cloudflare.state === 'no_data') {
    return (
      <Alert
        intent="info"
        title={t.analytics.noData}
        description={t.analytics.noDataHosts(cloudflare.hosts.join(', '))}
      />
    )
  }
  const weeks = [...cloudflare.weeks].reverse()
  return (
    <Surface title={t.analytics.traffic} icon={ChartLine} count={weeks.length}>
      {weeks.length === 0 ? (
        <Quiet>{t.analytics.noWeeks}</Quiet>
      ) : (
        <div className="overflow-x-auto">
          <Quiet>{t.analytics.sampled}</Quiet>
          {cloudflare.signupsConnected ? null : (
            <Quiet>
              {t.analytics.signupsNotConnected}{' '}
              <Link to="/setup" className="underline underline-offset-2">
                {t.analytics.connectSignups}
              </Link>
            </Quiet>
          )}
          <Table aria-label={t.analytics.traffic}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t.analytics.week}</Table.HeaderCell>
                <Table.HeaderCell align="right">{t.analytics.visits}</Table.HeaderCell>
                <Table.HeaderCell align="right">{t.analytics.pageViews}</Table.HeaderCell>
                <Table.HeaderCell align="right">{t.analytics.signups}</Table.HeaderCell>
                <Table.HeaderCell align="right">{t.analytics.conversion}</Table.HeaderCell>
                <Table.HeaderCell>{t.analytics.sources}</Table.HeaderCell>
                <Table.HeaderCell>{t.analytics.published}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {weeks.map((week) => (
                <WeekRow key={week.week} week={week} published={view.published} />
              ))}
            </Table.Body>
          </Table>
        </div>
      )}
    </Surface>
  )
}

function ShortLinks({ state }: { state: AnalyticsView['shortLinks'] }) {
  const { t } = useCopy()
  const c = t.analytics.shortLinks
  // A project without a sign up database already gets the Setup link under the traffic table.
  if (state.state === 'not_connected') return null
  if (state.state === 'not_tracked') return <Alert intent="info" title={c.notTracked} />
  if (state.state === 'failed') {
    return <Alert intent="destructive" title={c.failed} description={state.error} />
  }
  const weeks = [...state.weeks].reverse()
  return (
    <Surface title={c.heading} icon={Link2} count={weeks.length}>
      <Quiet>{c.exact}</Quiet>
      {weeks.length === 0 ? (
        <Quiet>{c.none}</Quiet>
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label={c.heading}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t.analytics.week}</Table.HeaderCell>
                <Table.HeaderCell>{c.channel}</Table.HeaderCell>
                <Table.HeaderCell>{c.post}</Table.HeaderCell>
                <Table.HeaderCell>{c.page}</Table.HeaderCell>
                <Table.HeaderCell align="right">{c.clicks}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {weeks.map((w) => (
                <Table.Row key={`${w.week} ${w.channel} ${w.page} ${w.piece}`}>
                  <Table.Cell className="font-mono">{w.week}</Table.Cell>
                  <Table.Cell>{w.channel}</Table.Cell>
                  <Table.Cell>{w.piece}</Table.Cell>
                  <Table.Cell className="font-mono">/{w.page}/</Table.Cell>
                  <Table.Cell align="right" numeric>
                    {w.clicks}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      )}
    </Surface>
  )
}

function GoogleSearch({ state }: { state: AnalyticsView['searchConsole'] }) {
  const { t } = useCopy()
  const g = t.analytics.google
  if (state.state === 'not_configured') {
    return (
      <Alert
        intent="info"
        title={g.notConfigured}
        description={t.analytics.missing(state.missing.join(', '))}
      />
    )
  }
  if (state.state === 'not_connected') {
    return (
      <Alert
        intent="info"
        title={g.notConnected}
        description={
          <a href="/api/connect/google" className="underline underline-offset-2">
            {g.connect}
          </a>
        }
      />
    )
  }
  if (state.state === 'no_property') return <Alert intent="info" title={g.noProperty} />
  if (state.state === 'failed') {
    return <Alert intent="destructive" title={g.failed} description={state.error} />
  }
  const weeks = [...state.weeks].reverse()
  return (
    <Surface title={g.heading} icon={Search} count={weeks.length}>
      <Quiet>{g.property(state.site)}</Quiet>
      {weeks.length === 0 ? (
        <Quiet>{t.analytics.noWeeks}</Quiet>
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label={g.heading}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t.analytics.week}</Table.HeaderCell>
                <Table.HeaderCell align="right">{g.clicks}</Table.HeaderCell>
                <Table.HeaderCell align="right">{g.impressions}</Table.HeaderCell>
                <Table.HeaderCell align="right">{g.position}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {weeks.map((w) => (
                <Table.Row key={w.week}>
                  <Table.Cell className="font-mono">{w.week}</Table.Cell>
                  <Table.Cell align="right" numeric>
                    {w.clicks}
                  </Table.Cell>
                  <Table.Cell align="right" numeric>
                    {w.impressions}
                  </Table.Cell>
                  <Table.Cell align="right" numeric>
                    {w.position ?? ''}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      )}
    </Surface>
  )
}

function ProjectAnalytics({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const analytics = useResource<AnalyticsView>(
    `/api/projects/${projectId}/analytics?weeks=${WEEKS}`,
    { everyMs: 300_000 },
  )
  if (analytics.error) {
    return (
      <Alert intent="destructive" title={t.analytics.loadError} description={analytics.error} />
    )
  }
  if (!analytics.data) return <Quiet role="status">{t.analytics.loading}</Quiet>
  return (
    <div className={STACK}>
      <Traffic view={analytics.data} />
      <ShortLinks state={analytics.data.shortLinks} />
      <GoogleSearch state={analytics.data.searchConsole} />
      <MarketingMix projectId={projectId} />
      <PostMetrics projectId={projectId} />
      <GitHubRepos projectId={projectId} />
      <Quiet>{t.analytics.notYet}</Quiet>
    </div>
  )
}

export default function AnalyticsPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.analytics.heading} lede={t.analytics.lede} />
      <ProjectScope label={t.analytics.summary} empty={t.analytics.noProject}>
        {({ project }) => <ProjectAnalytics key={project.id} projectId={project.id} />}
      </ProjectScope>
    </div>
  )
}
