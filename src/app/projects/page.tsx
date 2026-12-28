// Adapted from getloopscale/aifactory (Apache-2.0), src/app/agents/page.tsx. See NOTICE.
import { Alert, Badge, Button, Input, Table } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { FileText, FolderKanban, Plus, RefreshCw } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { CrawlRunView, PageView, ProjectPagesView, ProjectView } from '../../shared/panel'
import {
  PageHeader,
  Pane,
  Quiet,
  READABLE,
  Stats,
  Surface,
  Workbench,
} from '../components/ui/Surface'
import { ApiError, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime, pathOf } from '../lib/format'
import { useResource } from '../lib/live'
import { useProjectChoice } from '../lib/project-choice'

const RUN_TONE = { running: 'primary', done: 'success', failed: 'destructive' } as const

/** The colour of a page's HTTP status: fine, moved, or broken (no answer at all counts as broken). */
function statusVariant(status: number | null) {
  if (status === null || status >= 400) return 'destructive'
  return status >= 300 ? 'warning' : 'success'
}

/** The projects, each a button that shows its pages beside the list. */
function ProjectList({
  projects,
  selected,
  onSelect,
}: {
  projects: ProjectView[]
  selected: string | undefined
  onSelect: (id: string) => void
}) {
  const { t } = useCopy()
  return (
    <nav aria-label={t.projects.list}>
      <Surface title={t.projects.list} icon={FolderKanban} count={projects.length}>
        {projects.length === 0 ? (
          <Quiet>{t.projects.none}</Quiet>
        ) : (
          <ul className="divide-y divide-border">
            {projects.map((project) => {
              const active = project.id === selected
              return (
                <li key={project.id}>
                  {/* A row that chooses instead of leading somewhere, so it is a button and not a Row. */}
                  <button
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => onSelect(project.id)}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${active ? 'bg-muted font-medium text-foreground' : 'text-foreground/85 hover:bg-muted/40'}`}
                  >
                    <span
                      aria-hidden
                      className={`grid size-7 shrink-0 place-items-center rounded-md ${active ? 'bg-primary/15 text-foreground' : 'bg-muted text-muted-foreground'}`}
                    >
                      <FolderKanban className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{project.name}</span>
                      <span className="block truncate font-mono text-[11px] font-normal text-muted-foreground">
                        {project.siteUrl}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Surface>
    </nav>
  )
}

/** The form that adds a site. The server queues its first crawl and answers 409 for a site it already has. */
function NewProject({ onCreated }: { onCreated: (project: ProjectView) => void }) {
  const { t } = useCopy()
  const [name, setName] = useState('')
  const [siteUrl, setSiteUrl] = useState('')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage(undefined)
    try {
      const project = await post<ProjectView>('/api/projects', {
        name: name.trim(),
        siteUrl: siteUrl.trim(),
      })
      setName('')
      setSiteUrl('')
      onCreated(project)
    } catch (e) {
      setMessage(
        e instanceof ApiError && e.status === 409
          ? t.projects.exists
          : e instanceof Error
            ? e.message
            : String(e),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Surface title={t.projects.newProject} icon={Plus} padded>
      <form onSubmit={(e) => void submit(e)} className={`space-y-3 ${READABLE}`}>
        <label className="block text-sm">
          <span className="text-foreground">{t.projects.name}</span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t.projects.namePlaceholder}
            className="mt-1 w-full"
          />
        </label>
        <label className="block text-sm">
          <span className="text-foreground">{t.projects.siteUrl}</span>
          <Input
            type="url"
            inputMode="url"
            value={siteUrl}
            onChange={(e) => setSiteUrl(e.target.value)}
            placeholder={t.projects.siteUrlPlaceholder}
            className="mt-1 w-full"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            size="sm"
            disabled={busy || name.trim() === '' || siteUrl.trim() === ''}
          >
            {t.projects.create}
          </Button>
          {message ? (
            <span role="alert" className="text-sm text-destructive">
              {message}
            </span>
          ) : null}
        </div>
      </form>
    </Surface>
  )
}

/** The last crawl of a project: its state, when it ran, and what it found. */
function LastRun({ run }: { run: CrawlRunView | null }) {
  const { t, language } = useCopy()
  if (!run) {
    return (
      <Surface title={t.projects.lastRun} icon={RefreshCw}>
        <Quiet>{t.projects.noRun}</Quiet>
      </Surface>
    )
  }
  return (
    <Surface
      title={t.projects.lastRun}
      icon={RefreshCw}
      tone={RUN_TONE[run.state]}
      action={
        <Badge variant={RUN_TONE[run.state]} className="whitespace-nowrap">
          {t.projects.state[run.state]}
        </Badge>
      }
    >
      <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <MetaLine
          items={[
            `${t.projects.started} ${dateTime(run.startedAt, language)}`,
            run.finishedAt && `${t.projects.finished} ${dateTime(run.finishedAt, language)}`,
          ]}
        />
      </p>
      {run.error ? (
        <p role="alert" className="border-b border-border px-4 py-2 text-sm text-destructive">
          {run.error}
        </p>
      ) : null}
      <Stats
        label={t.projects.lastRun}
        items={[
          { label: t.projects.found, value: run.pagesFound },
          { label: t.projects.new, value: run.pagesNew },
          { label: t.projects.changed, value: run.pagesChanged },
          { label: t.projects.unchanged, value: run.pagesUnchanged },
          { label: t.projects.failed, value: run.pagesFailed },
        ]}
      />
    </Surface>
  )
}

/** The pages the crawl found, one row each. */
function PageTable({ pages }: { pages: PageView[] }) {
  const { t, language } = useCopy()
  const c = t.projects.columns
  return (
    <Surface title={t.projects.pages} icon={FileText} count={pages.length}>
      {pages.length === 0 ? (
        <Quiet>{t.projects.noPages}</Quiet>
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{c.url}</Table.HeaderCell>
              <Table.HeaderCell>{c.status}</Table.HeaderCell>
              <Table.HeaderCell>{c.title}</Table.HeaderCell>
              <Table.HeaderCell>{c.description}</Table.HeaderCell>
              <Table.HeaderCell align="right">{c.headings}</Table.HeaderCell>
              <Table.HeaderCell>{c.crawled}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {pages.map((page) => (
              <Table.Row key={page.id}>
                <Table.Cell className="max-w-56 font-mono text-xs">
                  <a
                    href={page.url}
                    target="_blank"
                    rel="noreferrer"
                    title={page.url}
                    className="block truncate underline-offset-2 hover:underline"
                  >
                    {pathOf(page.url)}
                  </a>
                </Table.Cell>
                <Table.Cell>
                  <Badge
                    variant={statusVariant(page.status)}
                    title={page.error ?? undefined}
                    className="whitespace-nowrap font-mono"
                  >
                    {page.status ?? t.projects.noStatus}
                  </Badge>
                </Table.Cell>
                <Table.Cell className="max-w-64">
                  {page.title ? (
                    <span className="line-clamp-2">{page.title}</span>
                  ) : (
                    <span className="text-muted-foreground">{t.projects.untitled}</span>
                  )}
                </Table.Cell>
                <Table.Cell className="max-w-80 text-[13px] text-foreground/80">
                  <span className="line-clamp-2">{page.description}</span>
                </Table.Cell>
                <Table.Cell align="right" numeric>
                  {page.headingCount}
                </Table.Cell>
                <Table.Cell className="whitespace-nowrap text-xs text-muted-foreground">
                  {dateTime(page.lastCrawledAt, language)}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      )}
    </Surface>
  )
}

/** One project: its site, its last crawl and its pages, read again while a crawl may be running. */
function ProjectDetail({ project }: { project: ProjectView }) {
  const { t } = useCopy()
  const view = useResource<ProjectPagesView>(`/api/projects/${project.id}/pages`, {
    everyMs: 15_000,
  })
  return (
    <>
      <Surface
        title={project.name}
        icon={FolderKanban}
        action={
          <a
            href={project.siteUrl}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-foreground underline underline-offset-2"
          >
            {project.siteUrl}
          </a>
        }
      >
        <span className="sr-only">
          {t.projects.site} {project.siteUrl}
        </span>
      </Surface>
      {view.error ? (
        <Alert intent="destructive" title={t.projects.pagesError} description={view.error} />
      ) : null}
      {view.data ? (
        <>
          <LastRun run={view.data.lastRun} />
          <PageTable pages={view.data.pages} />
        </>
      ) : view.error ? null : (
        <Surface label={t.projects.pages}>
          <Quiet>{t.projects.loading}</Quiet>
        </Surface>
      )}
    </>
  )
}

/** The sites LoopGTM works on: the list on the left, the chosen one's crawled pages on the right. */
export default function ProjectsPage() {
  const { t } = useCopy()
  const projects = useResource<ProjectView[]>('/api/projects', { everyMs: 60_000 })
  const list = projects.data ?? []
  const { selected, choose } = useProjectChoice(list)

  return (
    <Workbench
      columns="grid-cols-[320px_minmax(0,1fr)]"
      header={
        <>
          <PageHeader title={t.projects.heading} lede={t.projects.lede} />
          {projects.error ? (
            <div className="mb-4">
              <Alert
                intent="destructive"
                title={t.projects.loadError}
                description={projects.error}
              />
            </div>
          ) : null}
        </>
      }
    >
      <Pane>
        {projects.data ? (
          <ProjectList projects={list} selected={selected?.id} onSelect={choose} />
        ) : (
          <Surface label={t.projects.list}>
            <Quiet>{t.projects.loading}</Quiet>
          </Surface>
        )}
        <NewProject
          onCreated={(project) => {
            choose(project.id)
            void projects.reload()
          }}
        />
      </Pane>
      <Pane>{selected ? <ProjectDetail key={selected.id} project={selected} /> : null}</Pane>
    </Workbench>
  )
}
