// Adapted from getloopscale/aifactory (Apache-2.0), src/app/agents/page.tsx. See NOTICE.
import { Alert, Badge, Button, Textarea } from '@getloopscale/ui'
import { Markdown } from 'loopzero-ui/markdown'
import { BookOpenText, FileText, Link2, PenLine, RefreshCw } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { Link, useSearchParams } from 'react-router'

import {
  DOCUMENT_KINDS,
  type DocumentKind,
  type DocumentView,
  type ProjectView,
} from '../../shared/panel'
import { PageHeader, Pane, Quiet, Surface, type Tone, Workbench } from '../components/ui/Surface'
import { post, put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime, pathOf } from '../lib/format'
import { useResource } from '../lib/live'

/** What the list shows for a document: its state on the server, or what the page knows ahead of it. */
export type Shown = DocumentView['state'] | 'queued' | 'missing'

const TONE: Record<Shown, Tone> = {
  ready: 'success',
  writing: 'primary',
  queued: 'primary',
  failed: 'destructive',
  blocked: 'warning',
  missing: 'neutral',
}

const BADGE = {
  ready: 'success',
  writing: 'primary',
  queued: 'primary',
  failed: 'destructive',
  blocked: 'warning',
  missing: 'outline',
} as const

/** How often the documents are read again: often while one is being written, rarely otherwise. */
export const FAST_MS = 3_000
export const SLOW_MS = 30_000
/** How long a queued document waits for the job to mark it as being written before the page stops guessing. */
export const QUEUED_FOR_MS = 120_000

/**
 * The state to show: `queued` from the moment the owner asked until the job marks the document as being
 * written (the server only knows of a run once the job starts it), then whatever the server says.
 */
export function shownState(row: DocumentView | undefined, queued: boolean): Shown {
  if (queued && row?.state !== 'writing') return 'queued'
  return row?.state ?? 'missing'
}

/** A click on a link to another site opens it in a new tab, so reading a source does not leave the document. */
function openOutside(event: MouseEvent<HTMLElement>) {
  const anchor = (event.target as HTMLElement).closest('a')
  const href = anchor?.getAttribute('href')
  if (!href || !/^https?:\/\//i.test(href)) return
  event.preventDefault()
  window.open(href, '_blank', 'noopener,noreferrer')
}

/** The projects, as a choice; one project needs no choice, only its name. */
function ProjectChoice({
  projects,
  selected,
  onSelect,
}: {
  projects: ProjectView[]
  selected: ProjectView
  onSelect: (id: string) => void
}) {
  const { t } = useCopy()
  if (projects.length === 1) {
    return <span className="truncate font-mono text-[11px]">{selected.name}</span>
  }
  return (
    <label className="flex items-center gap-2">
      <span className="sr-only">{t.strategy.project}</span>
      <select
        value={selected.id}
        onChange={(e) => onSelect(e.target.value)}
        className="h-7 max-w-40 rounded-md border border-border bg-background px-2 text-xs text-foreground"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The six documents of the project, each a button that shows it beside the list. */
function DocumentList({
  rows,
  shown,
  selected,
  onSelect,
}: {
  rows: Map<DocumentKind, DocumentView>
  shown: (kind: DocumentKind) => Shown
  selected: DocumentKind
  onSelect: (kind: DocumentKind) => void
}) {
  const { t } = useCopy()
  return (
    <ul className="divide-y divide-border">
      {DOCUMENT_KINDS.map((kind) => {
        const row = rows.get(kind)
        const state = shown(kind)
        const active = kind === selected
        const changed = (row?.changedSources.length ?? 0) > 0
        return (
          <li key={kind}>
            {/* A row that chooses instead of leading somewhere, so it is a button and not a Row. */}
            <button
              type="button"
              aria-current={active ? 'true' : undefined}
              onClick={() => onSelect(kind)}
              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${active ? 'bg-muted font-medium text-foreground' : 'text-foreground/85 hover:bg-muted/40'}`}
            >
              <span
                aria-hidden
                className={`grid size-7 shrink-0 place-items-center rounded-md ${active ? 'bg-primary/15 text-foreground' : 'bg-muted text-muted-foreground'}`}
              >
                <FileText className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{t.strategy.kinds[kind]}</span>
                {changed || row?.editedAt ? (
                  <span className="block truncate text-[11px] font-normal text-muted-foreground">
                    {[changed ? t.strategy.changedMark : '', row?.editedAt ? t.strategy.edited : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                ) : null}
              </span>
              {changed ? (
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
              ) : null}
              <Badge variant={BADGE[state]} className="whitespace-nowrap">
                {t.strategy.state[state]}
              </Badge>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** The pages a document cites, with the ones that changed since it was written marked. */
function Sources({ row }: { row: DocumentView }) {
  const { t } = useCopy()
  const changed = new Set(row.changedSources)
  return (
    <Surface title={t.strategy.sources} icon={Link2} count={row.sources.length}>
      {row.sources.length === 0 ? (
        <Quiet>{t.strategy.noSources}</Quiet>
      ) : (
        <ul className="divide-y divide-border">
          {row.sources.map((source) => (
            <li key={source.ref} className="flex items-center gap-3 px-4 py-2 text-sm">
              <span className="w-10 shrink-0 font-mono text-xs text-muted-foreground">
                {source.ref}
              </span>
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                title={source.url}
                className="min-w-0 flex-1 truncate font-mono text-xs underline-offset-2 hover:underline"
              >
                {source.url}
              </a>
              {changed.has(source.url) ? (
                <Badge variant="warning" className="whitespace-nowrap">
                  {t.strategy.changedSource}
                </Badge>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Surface>
  )
}

/** The owner's edit of a document: the Markdown in a text box, saved over what the agent wrote. */
function Editor({
  title,
  initial,
  onSave,
  onCancel,
}: {
  title: string
  initial: string
  onSave: (content: string) => Promise<void>
  onCancel: () => void
}) {
  const { t } = useCopy()
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  async function save() {
    setBusy(true)
    setMessage(undefined)
    try {
      await onSave(draft)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t.strategy.editorHint}</p>
      <Textarea
        aria-label={t.strategy.editor(title)}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={24}
        className="w-full font-mono text-[13px]"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          disabled={busy || draft.trim() === '' || draft === initial}
          onClick={() => void save()}
        >
          {t.strategy.save}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t.strategy.cancel}
        </Button>
        {message ? (
          <span role="alert" className="text-sm text-destructive">
            {message}
          </span>
        ) : null}
      </div>
    </div>
  )
}

/** One document: why it is not ready, which cited pages changed, and its text to read or edit. */
function DocumentDetail({
  kind,
  row,
  state,
  onWrite,
  onSave,
}: {
  kind: DocumentKind
  row: DocumentView | undefined
  state: Shown
  onWrite: (kinds: DocumentKind[], replacesEdits: boolean) => Promise<void>
  onSave: (content: string) => Promise<void>
}) {
  const { t, language } = useCopy()
  const [editing, setEditing] = useState(false)
  const title = t.strategy.kinds[kind]
  const busy = state === 'writing' || state === 'queued'
  const content = row?.content ?? ''
  const edited = row?.editedAt != null
  const write = () => void onWrite([kind], edited)

  const actions = (
    <>
      {content && !editing ? (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
          <PenLine aria-hidden className="size-3.5" />
          {t.strategy.edit}
        </Button>
      ) : null}
      {!editing ? (
        <Button size="sm" variant="secondary" disabled={busy} onClick={write}>
          <RefreshCw aria-hidden className="size-3.5" />
          {row ? t.strategy.rewrite : t.strategy.write}
        </Button>
      ) : null}
    </>
  )

  const when = [
    row?.generatedAt ? `${t.strategy.written} ${dateTime(row.generatedAt, language)}` : '',
    row?.editedAt ? `${t.strategy.editedAt} ${dateTime(row.editedAt, language)}` : '',
    row?.model ?? '',
  ].filter(Boolean)

  return (
    <>
      <Surface
        title={title}
        icon={BookOpenText}
        tone={TONE[state]}
        action={
          <Badge variant={BADGE[state]} className="whitespace-nowrap">
            {t.strategy.state[state]}
          </Badge>
        }
      >
        {/* Under the heading and not in it, so the buttons wrap on a phone instead of leaving the screen. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2">
          <p className="min-w-60 flex-1 text-xs text-muted-foreground">{when.join(' · ')}</p>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
        {state === 'writing' ? <Quiet role="status">{t.strategy.writingNow}</Quiet> : null}
        {state === 'queued' ? <Quiet role="status">{t.strategy.queuedNow}</Quiet> : null}
        {state === 'missing' ? <Quiet>{t.strategy.notWritten}</Quiet> : null}
        {(state === 'failed' || state === 'blocked') && row?.error ? (
          <div className="p-4">
            <Alert
              intent={state === 'failed' ? 'destructive' : 'warning'}
              title={state === 'failed' ? t.strategy.failedTitle : t.strategy.blockedTitle}
              description={
                <>
                  {row.error}
                  {content ? ` ${t.strategy.keptContent}` : ''}
                </>
              }
            />
          </div>
        ) : null}
        {row && row.changedSources.length > 0 && !busy ? (
          <div className="p-4">
            <Alert
              intent="warning"
              title={t.strategy.changedTitle(row.changedSources.length)}
              description={
                <>
                  {t.strategy.changedBody}
                  <ul className="mt-1 list-disc pl-5 font-mono text-xs">
                    {row.changedSources.map((url) => (
                      <li key={url}>
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2"
                        >
                          {pathOf(url)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              }
              action={
                <Button size="sm" onClick={write}>
                  {t.strategy.regenerate}
                </Button>
              }
            />
          </div>
        ) : null}
      </Surface>

      {content ? (
        <Surface label={title} padded>
          {editing ? (
            <Editor
              title={title}
              initial={content}
              onCancel={() => setEditing(false)}
              onSave={async (next) => {
                await onSave(next)
                setEditing(false)
              }}
            />
          ) : (
            <Markdown source={content} onClick={openOutside} className="max-w-3xl" />
          )}
        </Surface>
      ) : null}

      {row && row.sources.length > 0 ? <Sources row={row} /> : null}
    </>
  )
}

/** The documents of one project, read again often while one of them is being written. */
function ProjectDocuments({
  project,
  projects,
  onProject,
}: {
  project: ProjectView
  projects: ProjectView[]
  onProject: (id: string) => void
}) {
  const { t } = useCopy()
  const [params, setParams] = useSearchParams()
  // When the owner asked for each document; the job marks it as being written only once it starts.
  const [queued, setQueued] = useState<Partial<Record<DocumentKind, number>>>({})
  const [fast, setFast] = useState(false)
  const [message, setMessage] = useState<string>()
  const path = `/api/projects/${project.id}/documents`
  const documents = useResource<DocumentView[]>(path, { everyMs: fast ? FAST_MS : SLOW_MS })

  const rows = new Map((documents.data ?? []).map((row) => [row.kind, row]))
  const isQueued = (kind: DocumentKind) => queued[kind] !== undefined
  const shown = (kind: DocumentKind) => shownState(rows.get(kind), isQueued(kind))

  // A queued document stops being a guess once the server says it is being written, or after a while.
  const data = documents.data
  useEffect(() => {
    if (!data) return
    setQueued((last) => {
      const now = Date.now()
      const next = { ...last }
      for (const [kind, at] of Object.entries(last) as [DocumentKind, number][]) {
        const row = data.find((r) => r.kind === kind)
        if (row?.state === 'writing' || now - at > QUEUED_FOR_MS) delete next[kind]
      }
      return Object.keys(next).length === Object.keys(last).length ? last : next
    })
  }, [data])
  const waiting =
    Object.keys(queued).length > 0 || (data ?? []).some((row) => row.state === 'writing')
  useEffect(() => setFast(waiting), [waiting])

  const wanted = params.get('doc')
  const selected = DOCUMENT_KINDS.find((k) => k === wanted) ?? DOCUMENT_KINDS[0]
  const choose = (kind: DocumentKind) =>
    setParams({ project: project.id, doc: kind }, { replace: true })

  async function write(kinds: DocumentKind[] | undefined, replacesEdits: boolean) {
    if (replacesEdits && !window.confirm(t.strategy.rewriteReplaces)) return
    setMessage(undefined)
    try {
      await post(path, kinds ? { kinds } : {})
      const at = Date.now()
      setQueued((last) => ({
        ...last,
        ...Object.fromEntries((kinds ?? DOCUMENT_KINDS).map((k) => [k, at])),
      }))
      void documents.reload()
    } catch (e) {
      setMessage(`${t.strategy.requestError}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  async function writeAll() {
    const edited = (data ?? []).filter((row) => row.editedAt).length
    if (edited > 0 && !window.confirm(t.strategy.writeAllReplaces(edited))) return
    await write(undefined, false)
  }

  async function save(kind: DocumentKind, content: string) {
    await put(`${path}/${kind}`, { content })
    await documents.refresh()
  }

  const anyBusy = DOCUMENT_KINDS.some((k) => ['writing', 'queued'].includes(shown(k)))

  return (
    <>
      <Pane>
        <nav aria-label={t.strategy.documents}>
          <Surface
            title={t.strategy.documents}
            icon={FileText}
            action={<ProjectChoice projects={projects} selected={project} onSelect={onProject} />}
          >
            {documents.data ? (
              <DocumentList rows={rows} shown={shown} selected={selected} onSelect={choose} />
            ) : (
              <Quiet>{t.strategy.loading}</Quiet>
            )}
            <div className="border-t border-border px-4 py-3">
              <Button
                size="sm"
                disabled={!documents.data || anyBusy}
                onClick={() => void writeAll()}
              >
                <RefreshCw aria-hidden className="size-3.5" />
                {t.strategy.writeAll}
              </Button>
            </div>
          </Surface>
        </nav>
        {message ? <Alert intent="destructive" title={message} /> : null}
      </Pane>
      <Pane>
        {documents.error ? (
          <Alert intent="destructive" title={t.strategy.loadError} description={documents.error} />
        ) : null}
        {documents.data ? (
          <DocumentDetail
            key={`${project.id}:${selected}`}
            kind={selected}
            row={rows.get(selected)}
            state={shown(selected)}
            onWrite={(kinds, replacesEdits) => write(kinds, replacesEdits)}
            onSave={(content) => save(selected, content)}
          />
        ) : null}
      </Pane>
    </>
  )
}

/** The strategy documents of a project: the six on the left, the chosen one to read or edit on the right. */
export default function StrategyPage() {
  const { t } = useCopy()
  const projects = useResource<ProjectView[]>('/api/projects', { everyMs: 60_000 })
  const [params, setParams] = useSearchParams()
  const list = projects.data ?? []
  const selected = list.find((p) => p.id === params.get('project')) ?? list[0]

  return (
    <Workbench
      columns="grid-cols-[320px_minmax(0,1fr)]"
      header={
        <>
          <PageHeader title={t.strategy.heading} lede={t.strategy.lede} />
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
      {!projects.data ? (
        <Pane>
          <Surface label={t.strategy.documents}>
            <Quiet>{t.strategy.loading}</Quiet>
          </Surface>
        </Pane>
      ) : !selected ? (
        <Pane>
          <Surface label={t.strategy.documents} padded>
            <p className="text-sm text-muted-foreground">{t.strategy.noProject}</p>
            <Link to="/projects" className="text-sm underline underline-offset-2">
              {t.strategy.addProject}
            </Link>
          </Surface>
        </Pane>
      ) : (
        <ProjectDocuments
          key={selected.id}
          project={selected}
          projects={list}
          onProject={(id) => setParams({ project: id }, { replace: true })}
        />
      )}
    </Workbench>
  )
}
