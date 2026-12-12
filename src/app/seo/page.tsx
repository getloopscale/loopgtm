import { Alert, Badge, Button } from '@getloopscale/ui'
import {
  CircleCheck,
  ClipboardCopy,
  ExternalLink,
  Gauge,
  LinkIcon,
  ListChecks,
  SearchCheck,
  ShieldQuestion,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import {
  FINDING_KINDS,
  type AuditFindingView,
  type AuditView,
  type FindingKind,
  type PageSpeedView,
  type ProjectView,
} from '../../shared/panel'
import { CodeFixAttempts, FixPullRequest, useCodeFixAttempts } from '../components/FixPullRequest'
import { ProjectScope } from '../components/ProjectScope'
import { Rankings } from './Rankings'
import { PageHeader, Quiet, READABLE, STACK, Stats, Surface, TABLE } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { ACCOUNTS_DOC } from '../lib/docs'
import { dateTime, pathOf } from '../lib/format'
import { useResource } from '../lib/live'

/** How often the audit is read again: often while one runs or waits to run, rarely otherwise. */
export const FAST_MS = 3_000
export const SLOW_MS = 30_000
/** How long the page says an audit is queued before it stops guessing; the job usually starts in seconds. */
export const QUEUED_FOR_MS = 180_000

export type Grouping = 'page' | 'kind'

/** The findings under a heading each: one per page in the order found, or one per kind in a fixed order. */
export function groupFindings(
  findings: AuditFindingView[],
  by: Grouping,
): { key: string; items: AuditFindingView[] }[] {
  const groups = new Map<string, AuditFindingView[]>()
  if (by === 'kind') for (const kind of FINDING_KINDS) groups.set(kind, [])
  for (const finding of findings) {
    const key = by === 'page' ? finding.pageUrl : finding.kind
    groups.set(key, [...(groups.get(key) ?? []), finding])
  }
  return [...groups].filter(([, items]) => items.length > 0).map(([key, items]) => ({ key, items }))
}

/**
 * Whether the page should say an audit is on its way: the owner asked, and no audit started after
 * that yet, for a while.
 */
export function stillQueued(askedAt: number | null, startedAt: string | undefined, now: number) {
  if (askedAt === null || now - askedAt > QUEUED_FOR_MS) return false
  // A second of slack: the server's clock and this browser's are not the same clock.
  return !startedAt || Date.parse(startedAt) < askedAt - 1_000
}

function CopyButton({ text }: { text: string }) {
  const { t } = useCopy()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2_000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(true))
      }}
    >
      <ClipboardCopy aria-hidden className="size-3.5" />
      <span aria-live="polite">{copied ? t.seo.copied : t.seo.copy}</span>
    </Button>
  )
}

function Finding({
  finding,
  by,
  projectId,
}: {
  finding: AuditFindingView
  by: Grouping
  projectId: string
}) {
  const { t } = useCopy()
  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <p className="font-medium">
        {by === 'page' ? (t.findingKinds[finding.kind] ?? finding.kind) : pathOf(finding.pageUrl)}
      </p>
      <p className="break-words text-muted-foreground">{finding.detail}</p>
      <div className="rounded-md border border-border bg-muted/40 px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            {t.seo.fix}
          </span>
          <CopyButton text={finding.fix} />
        </div>
        <p className="whitespace-pre-wrap break-words">{finding.fix}</p>
      </div>
      <FixPullRequest
        projectId={projectId}
        source="audit"
        sourceId={finding.id}
        pullRequestUrl={finding.pullRequestUrl}
      />
    </li>
  )
}

function Findings({ findings, projectId }: { findings: AuditFindingView[]; projectId: string }) {
  const { t } = useCopy()
  const [by, setBy] = useState<Grouping>('page')
  return (
    <Surface
      title={t.seo.findings}
      icon={ListChecks}
      tone="warning"
      count={findings.length}
      action={
        <div role="group" aria-label={t.seo.group} className="flex rounded-md bg-muted p-0.5">
          {(['page', 'kind'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={by === option}
              onClick={() => setBy(option)}
              className={`rounded px-2 py-0.5 text-xs ${by === option ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground'}`}
            >
              {option === 'page' ? t.seo.byPage : t.seo.byKind}
            </button>
          ))}
        </div>
      }
    >
      {groupFindings(findings, by).map((group) => {
        const heading = by === 'page' ? pathOf(group.key) : (t.findingKinds[group.key] ?? group.key)
        return (
          <section key={group.key} aria-label={heading} className="border-t border-border">
            <h3 className="flex items-center gap-2 bg-muted/40 px-4 py-2 text-sm font-medium">
              <span className="min-w-0 truncate">{heading}</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {group.items.length}
              </span>
            </h3>
            <ul className="divide-y divide-border">
              {group.items.map((finding) => (
                <Finding key={finding.id} finding={finding} by={by} projectId={projectId} />
              ))}
            </ul>
          </section>
        )
      })}
    </Surface>
  )
}

/** The positive answer of an audit with no finding, with what was checked so it means something. */
function Clean({ pages, links }: { pages: number; links: number }) {
  const { t } = useCopy()
  return (
    <Surface title={t.seo.clean} icon={CircleCheck} tone="success" padded>
      <p className="text-sm">{t.seo.cleanBody(pages, links)}</p>
      <ul className="grid gap-x-6 gap-y-1 text-sm text-muted-foreground sm:grid-cols-2">
        {FINDING_KINDS.map((kind) => (
          <li key={kind} className="flex items-center gap-2">
            <CircleCheck aria-hidden className="size-3.5 shrink-0 text-success" />
            {t.findingKinds[kind as FindingKind]}
          </li>
        ))}
      </ul>
    </Surface>
  )
}

function score(value: number | null): ReactNode {
  if (value === null) return '·'
  const tone = value >= 90 ? 'text-success' : value >= 50 ? 'text-warning' : 'text-destructive'
  return <span className={tone}>{value}</span>
}

function Speed({ note, speed }: { note: string | null; speed: PageSpeedView[] }) {
  const { t } = useCopy()
  if (note) {
    return (
      <Surface title={t.seo.speed} icon={Gauge} padded>
        <Alert
          intent="info"
          title={t.seo.speedMissing}
          description={
            <span className="space-y-1">
              <span className="block">{note}</span>
              <a
                href={ACCOUNTS_DOC.pageSpeed}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-2"
              >
                {t.seo.speedHowTo}
                <ExternalLink aria-hidden className="size-3" />
              </a>
            </span>
          }
        />
      </Surface>
    )
  }
  if (speed.length === 0) return null
  return (
    <Surface title={t.seo.speed} icon={Gauge} count={speed.length}>
      <div className="overflow-x-auto">
        <table className={TABLE.table}>
          <thead className={TABLE.head}>
            <tr>
              <th className={TABLE.th}>{t.seo.page}</th>
              <th className={`${TABLE.th} text-right`}>{t.seo.performance}</th>
              <th className={`${TABLE.th} text-right`}>{t.seo.accessibility}</th>
              <th className={`${TABLE.th} text-right`}>{t.seo.bestPractices}</th>
              <th className={`${TABLE.th} text-right`}>{t.seo.seoScore}</th>
              <th className={`${TABLE.th} text-right`}>{t.seo.lcp}</th>
              <th className={`${TABLE.th} text-right`}>{t.seo.cls}</th>
              <th className={`${TABLE.th} text-right`}>{t.seo.tbt}</th>
            </tr>
          </thead>
          <tbody>
            {speed.map((row) => (
              <tr key={row.id} className={TABLE.row}>
                <td className={`${TABLE.td} max-w-60 truncate font-mono text-xs`}>
                  {pathOf(row.url)}
                </td>
                {row.error ? (
                  <td colSpan={7} className={`${TABLE.td} text-muted-foreground`}>
                    {t.seo.speedError}: {row.error}
                  </td>
                ) : (
                  <>
                    <td className={TABLE.number}>{score(row.performance)}</td>
                    <td className={TABLE.number}>{score(row.accessibility)}</td>
                    <td className={TABLE.number}>{score(row.bestPractices)}</td>
                    <td className={TABLE.number}>{score(row.seo)}</td>
                    <td className={TABLE.number}>
                      {row.lcpMs === null ? '·' : `${(row.lcpMs / 1000).toFixed(1)} s`}
                    </td>
                    <td className={TABLE.number}>{row.cls === null ? '·' : row.cls.toFixed(2)}</td>
                    <td className={TABLE.number}>{row.tbtMs === null ? '·' : `${row.tbtMs} ms`}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Surface>
  )
}

function ProjectAudit({ project, choice }: { project: ProjectView; choice: ReactNode }) {
  const { t, language } = useCopy()
  const path = `/api/projects/${project.id}/audit`
  const [askedAt, setAskedAt] = useState<number | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  // The page cannot know the run state before it reads; it reads fast until it knows nothing is running.
  const [fast, setFast] = useState(false)
  const view = useResource<AuditView>(path, { everyMs: fast ? FAST_MS : SLOW_MS })
  const attempts = useCodeFixAttempts(project.id, fast ? FAST_MS : SLOW_MS)
  const audit = view.data?.audit
  const run = audit?.run
  const queued = stillQueued(askedAt, run?.startedAt, now)
  const running = run?.state === 'running'

  useEffect(() => setFast(queued || running), [queued, running])
  useEffect(() => {
    if (!queued) return
    const timer = setInterval(() => setNow(Date.now()), FAST_MS)
    return () => clearInterval(timer)
  }, [queued])

  async function start() {
    setBusy(true)
    setRunError(null)
    try {
      await post(`${path}`)
      const at = Date.now()
      setAskedAt(at)
      setNow(at)
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const findings = audit?.findings ?? []
  const unverified = run?.linksUnverified ?? []
  return (
    <CodeFixAttempts attempts={attempts}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>{choice}</div>
        <Button size="sm" onClick={start} disabled={busy || queued || running}>
          <SearchCheck aria-hidden className="size-4" />
          {audit ? t.seo.runAgain : t.seo.run}
        </Button>
      </div>
      {runError ? (
        <Alert intent="destructive" title={t.seo.runError} description={runError} />
      ) : null}
      {queued || running ? (
        <Alert intent="info" title={running ? t.seo.running : t.seo.queued} />
      ) : null}
      {view.error ? (
        <Alert intent="destructive" title={t.seo.loadError} description={view.error} />
      ) : null}
      {!view.data ? (
        view.error ? null : (
          <Surface label={t.seo.summary}>
            <Quiet role="status">{t.seo.loading}</Quiet>
          </Surface>
        )
      ) : !audit || !run ? (
        <Surface label={t.seo.summary} padded>
          <p className="text-sm text-muted-foreground">{t.seo.never}</p>
        </Surface>
      ) : (
        <>
          {run.state === 'failed' ? (
            <Alert intent="destructive" title={t.seo.failed} description={run.error ?? undefined} />
          ) : null}
          <Surface
            title={t.seo.summary}
            icon={SearchCheck}
            lede={run.finishedAt ? t.seo.finishedAt(dateTime(run.finishedAt, language)) : undefined}
          >
            <Stats
              label={t.seo.summary}
              items={[
                { label: t.seo.pages, value: run.pages ?? '·' },
                { label: t.seo.links, value: run.linksChecked ?? '·' },
                { label: t.seo.findings, value: findings.length },
                { label: t.seo.unverified, value: unverified.length },
              ]}
            />
            {findings.length > 0 ? (
              <ul
                aria-label={t.seo.byKind}
                className="flex flex-wrap gap-1.5 border-t border-border px-4 py-3"
              >
                {groupFindings(findings, 'kind').map((group) => (
                  <li key={group.key}>
                    <Badge variant="warning" className="whitespace-nowrap normal-case">
                      {t.findingKinds[group.key] ?? group.key}: {group.items.length}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : null}
          </Surface>
          {run.state === 'done' && findings.length === 0 ? (
            <Clean pages={run.pages ?? 0} links={run.linksChecked ?? 0} />
          ) : findings.length > 0 ? (
            <Findings findings={findings} projectId={project.id} />
          ) : null}
          {unverified.length > 0 ? (
            <Surface title={t.seo.unverified} icon={ShieldQuestion} count={unverified.length}>
              <p className={`px-4 py-2 text-sm text-muted-foreground ${READABLE}`}>
                {t.seo.unverifiedLede}
              </p>
              <ul className="divide-y divide-border">
                {unverified.map((link) => (
                  <li
                    key={link.url}
                    className="flex items-center justify-between gap-3 px-4 py-2 text-sm"
                  >
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-start gap-1.5 underline-offset-2 hover:underline"
                    >
                      <LinkIcon
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="break-all">{link.url}</span>
                    </a>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {t.seo.status} {link.status}
                    </span>
                  </li>
                ))}
              </ul>
            </Surface>
          ) : null}
          <Speed note={run.speedNote} speed={audit.speed} />
        </>
      )}
      <Rankings projectId={project.id} />
    </CodeFixAttempts>
  )
}

/** The latest SEO audit of a project: what was checked, what is wrong, and how to fix it. */
export default function SeoPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.seo.heading} lede={t.seo.lede} />
      <ProjectScope label={t.seo.summary} empty={t.seo.noProject}>
        {({ project, choice }) => (
          <ProjectAudit key={project.id} project={project} choice={choice} />
        )}
      </ProjectScope>
    </div>
  )
}
