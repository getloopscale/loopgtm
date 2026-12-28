import { Button, Input, RadioGroup, Textarea } from '@getloopscale/ui'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'

import {
  MEETING_AGENDAS,
  MEETING_CONTEXT_MAX,
  type MeetingAgenda,
  type MeetingListItem,
} from '../../shared/meetings'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, Row, Rows, STACK, Surface } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'
import { MeetingChat, StateTag } from './MeetingChat'

const meetingPath = (projectId: string, meetingId: string) =>
  `/meetings?project=${projectId}&meeting=${meetingId}`

/** The window where the owner picks an agenda and, if they want, tells the bots something. */
function CallDialog({
  projectId,
  onClose,
  onStarted,
}: {
  projectId: string
  onClose: () => void
  onStarted: (meetingId: string) => void
}) {
  const { t } = useCopy()
  const c = t.meetings
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [agenda, setAgenda] = useState<MeetingAgenda>('weekly-diagnosis')
  const [context, setContext] = useState('')
  const [launchDate, setLaunchDate] = useState('')
  const launch = agenda === 'launch'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => panel.current?.focus(), [])

  function start(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(undefined)
    void (async () => {
      try {
        const said = context.trim()
        const meeting = await post<MeetingListItem>(`/api/projects/${projectId}/meetings`, {
          agenda,
          ...(said ? { context: said } : {}),
          ...(launch && launchDate ? { launchDate } : {}),
        })
        onStarted(meeting.id)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        setBusy(false)
      }
    })()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4">
      <button
        type="button"
        aria-label={c.close}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.stopPropagation()
            onClose()
          }
        }}
        className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none"
      >
        <header className="flex items-start gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-semibold">
              {c.call}
            </h2>
            <p className="text-sm text-muted-foreground">{c.callLede}</p>
          </div>
          <Button size="sm" variant="ghost" aria-label={c.close} onClick={onClose}>
            <X aria-hidden className="size-4" />
          </Button>
        </header>
        <form onSubmit={start} className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">{c.agenda}</legend>
              <RadioGroup
                value={agenda}
                onValueChange={(key) => setAgenda(key as MeetingAgenda)}
                aria-label={c.agenda}
                className="gap-2"
              >
                {MEETING_AGENDAS.map((key) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 has-[[data-state=checked]]:border-primary"
                  >
                    <RadioGroup.Item value={key} className="mt-1 shrink-0" />
                    <span>
                      <span className="block text-sm font-medium">{c.agendas[key]}</span>
                      <span className="block text-xs text-muted-foreground">
                        {c.agendaLedes[key]}
                      </span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
            <label className="text-sm">
              <span className="block">{launch ? c.contextLaunch : c.context}</span>
              <Textarea
                aria-label={launch ? c.contextLaunch : c.context}
                aria-required={launch}
                value={context}
                onChange={(e) => setContext(e.target.value)}
                maxLength={MEETING_CONTEXT_MAX}
                rows={3}
                className="mt-1 w-full"
              />
            </label>
            {launch ? (
              <label className="text-sm">
                <span className="block">{c.launchDate}</span>
                <Input
                  type="date"
                  aria-label={c.launchDate}
                  value={launchDate}
                  onChange={(e) => setLaunchDate(e.target.value)}
                  className="mt-1 w-full sm:w-auto"
                />
                <span className="mt-1 block text-xs text-muted-foreground">{c.launchDateHint}</span>
              </label>
            ) : null}
          </div>
          <footer className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
            <div className="min-w-0 flex-1">
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
            <Button type="submit" disabled={busy}>
              {busy ? c.starting : c.start}
            </Button>
          </footer>
        </form>
      </div>
    </div>
  )
}

function MeetingList({
  projectId,
  meetings,
  current,
}: {
  projectId: string
  meetings: MeetingListItem[]
  current: string | null
}) {
  const { t, language } = useCopy()
  const c = t.meetings
  if (meetings.length === 0) return <Quiet>{c.none}</Quiet>
  return (
    <Rows label={c.list}>
      {meetings.map((m) => (
        <Row
          key={m.id}
          to={meetingPath(projectId, m.id)}
          current={m.id === current}
          title={c.agendas[m.agenda]}
          meta={c.ledBy(m.convener, dateTime(m.createdAt, language))}
          detail={m.state === 'failed' ? m.error : undefined}
          trail={
            <>
              {m.state === 'closed' ? <span>{c.actionCount(m.actions)}</span> : null}
              <StateTag state={m.state} />
            </>
          }
        />
      ))}
    </Rows>
  )
}

function ProjectMeetings({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const c = t.meetings
  const [params, setParams] = useSearchParams()
  const current = params.get('meeting')
  const list = useResource<MeetingListItem[]>(`/api/projects/${projectId}/meetings`, {
    everyMs: 10_000,
  })
  const [calling, setCalling] = useState(false)

  return (
    <div className={STACK}>
      <Surface
        title={c.list}
        count={list.data?.length}
        action={
          <Button size="sm" onClick={() => setCalling(true)}>
            {c.call}
          </Button>
        }
      >
        {list.error && !list.data ? <Quiet>{list.error}</Quiet> : null}
        {list.data ? (
          <MeetingList projectId={projectId} meetings={list.data} current={current} />
        ) : (
          <Quiet role="status">{c.loading}</Quiet>
        )}
      </Surface>
      {current ? (
        <>
          <Link to={`/meetings?project=${projectId}`} className="text-sm underline">
            {c.back}
          </Link>
          <MeetingChat key={current} projectId={projectId} meetingId={current} />
        </>
      ) : null}
      {calling ? (
        <CallDialog
          projectId={projectId}
          onClose={() => setCalling(false)}
          onStarted={(id) => {
            setCalling(false)
            void list.reload()
            setParams({ project: projectId, meeting: id })
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * `/meetings?project=<id>&meeting=<id>`: the project's meetings of bots, one of them open, and the
 * way to call a new one. The links on meeting action cards lead here.
 */
export default function MeetingsPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.meetings.heading} lede={t.meetings.lede} />
      <ProjectScope label={t.meetings.summaryLabel} empty={t.meetings.noProject}>
        {({ project }) => <ProjectMeetings key={project.id} projectId={project.id} />}
      </ProjectScope>
    </div>
  )
}
