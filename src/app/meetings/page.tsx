import { Alert, Button, Textarea } from '@getloopscale/ui'
import { UsersRound, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'

import {
  ACTIVE_MEETING_STATES,
  MEETING_AGENDAS,
  MEETING_CONTEXT_MAX,
  type CitedView,
  type MeetingActionView,
  type MeetingAgenda,
  type MeetingListItem,
  type MeetingTurnView,
  type MeetingView,
} from '../../shared/meetings'
import { AnalyzedAnswerView, type CitedText } from '../components/AnalyzedAnswer'
import { ProjectScope } from '../components/ProjectScope'
import {
  PageHeader,
  Quiet,
  Row,
  Rows,
  STACK,
  Stats,
  Surface,
  TABLE,
} from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'

const meetingPath = (projectId: string, meetingId: string) =>
  `/meetings?project=${projectId}&meeting=${meetingId}`

const isActive = (state: MeetingListItem['state']) => ACTIVE_MEETING_STATES.includes(state)

/** A text of the meeting, its numbers linked to the pack as an analyst answer's are. */
function Cited({ text, view }: { text: CitedView; view: MeetingView }) {
  const answer: CitedText = {
    parts: text.parts,
    citations: text.citations,
    results: view.pack.results,
    charts: [],
    unverified: [],
    language: view.meeting.language,
  }
  return <AnalyzedAnswerView answer={answer} />
}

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
              {MEETING_AGENDAS.map((key) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 has-[:checked]:border-primary"
                >
                  <input
                    type="radio"
                    name="agenda"
                    value={key}
                    checked={agenda === key}
                    onChange={() => setAgenda(key)}
                    className="mt-1"
                  />
                  <span>
                    <span className="block text-sm font-medium">{c.agendas[key]}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.agendaLedes[key]}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="text-sm">
              <span className="block">{c.context}</span>
              <Textarea
                aria-label={c.context}
                value={context}
                onChange={(e) => setContext(e.target.value)}
                maxLength={MEETING_CONTEXT_MAX}
                rows={3}
                className="mt-1 w-full"
              />
            </label>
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

function StateTag({ state }: { state: MeetingListItem['state'] }) {
  const { t } = useCopy()
  const tone =
    state === 'failed'
      ? 'border-destructive/40 text-destructive'
      : state === 'closed'
        ? 'border-success/40 text-success'
        : 'border-primary/40 text-primary'
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${tone}`}>
      {t.meetings.states[state]}
    </span>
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

/** The daily reads of a tracked metric as a line, oldest first; nothing below two reads. */
function Sparkline({
  label,
  readings,
}: {
  label: string
  readings: MeetingActionView['readings']
}) {
  const { t } = useCopy()
  if (readings.length < 2) return null
  const values = readings.map((r) => r.value)
  const min = Math.min(...values)
  const span = Math.max(...values) - min || 1
  const [w, h] = [64, 18]
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - 1 - ((v - min) / span) * (h - 2)}`)
    .join(' ')
  return (
    <svg
      role="img"
      aria-label={t.meetings.trend(label)}
      viewBox={`0 0 ${w} ${h}`}
      className="mt-1 h-[18px] w-16 overflow-visible text-primary"
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

const OUTCOME_TONE: Record<NonNullable<MeetingActionView['outcome']>, string> = {
  hit: 'border-success/40 text-success',
  miss: 'border-destructive/40 text-destructive',
  unknown: 'border-border text-muted-foreground',
}

/** Where the action's number stands: its last read, the reads so far and, past the deadline, the outcome. */
function Tracked({ action }: { action: MeetingActionView }) {
  const { t } = useCopy()
  const c = t.meetings
  if (action.state !== 'started') return null
  return (
    <>
      <span className="block font-mono tabular-nums">{action.currentText ?? c.notRead}</span>
      <Sparkline label={action.metricLabel} readings={action.readings} />
      {action.outcome ? (
        <span
          className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${OUTCOME_TONE[action.outcome]}`}
        >
          {c.outcomes[action.outcome]}
        </span>
      ) : null}
      {action.outcomeReason ? (
        <span className="block text-xs text-muted-foreground">{action.outcomeReason}</span>
      ) : null}
    </>
  )
}

/** Files a held action's card in the queue. */
function FileButton({ path, onFiled }: { path: string; onFiled: () => void }) {
  const { t } = useCopy()
  const c = t.meetings
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        className="mt-1"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          setError(undefined)
          void post(path).then(
            () => {
              setBusy(false)
              onFiled()
            },
            (e: unknown) => {
              setBusy(false)
              setError(e instanceof Error ? e.message : String(e))
            },
          )
        }}
      >
        {busy ? c.filing : c.file}
      </Button>
      {error ? (
        <span role="alert" className="block text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </>
  )
}

/** Columns a phone leaves out: the action's own cell repeats them there. */
const WIDE_ONLY = 'hidden md:table-cell'

/** The action's state, why, and the button that files it when it is held. */
function Status({
  action,
  actionPath,
  onFiled,
}: {
  action: MeetingActionView
  actionPath: (actionId: string) => string
  onFiled: () => void
}) {
  const { t } = useCopy()
  const c = t.meetings
  return (
    <>
      <span className="block text-xs font-medium">{c.actionStates[action.state]}</span>
      {action.stateReason ? (
        <span className="block text-xs text-muted-foreground">{action.stateReason}</span>
      ) : null}
      {action.state === 'held' ? (
        <FileButton path={`${actionPath(action.id)}/file`} onFiled={onFiled} />
      ) : null}
    </>
  )
}

function ActionsTable({
  actions,
  actionPath,
  onFiled,
}: {
  actions: MeetingActionView[]
  /** The address of an action of this meeting. */
  actionPath: (actionId: string) => string
  onFiled: () => void
}) {
  const { t } = useCopy()
  const c = t.meetings
  return (
    <div className="overflow-x-auto">
      <table aria-label={c.actions} className={TABLE.table}>
        <thead className={TABLE.head}>
          <tr>
            <th className={TABLE.th}>{c.action}</th>
            <th className={TABLE.th}>{c.owner}</th>
            <th className={TABLE.th}>{c.measureHead}</th>
            <th className={`${TABLE.th} text-right`}>{c.deadline}</th>
            <th className={`${TABLE.th} text-right`}>{c.ice}</th>
            <th className={`${TABLE.th} ${WIDE_ONLY}`}>{c.status}</th>
            <th className={`${TABLE.th} ${WIDE_ONLY}`}>{c.tracked}</th>
          </tr>
        </thead>
        <tbody>
          {actions.map((a) => (
            <tr key={a.id} id={`action-${a.id}`} className={`${TABLE.row} align-top`}>
              <td className={`${TABLE.td} min-w-56`}>
                <span className="block font-medium">{a.title}</span>
                <span className="block text-xs text-muted-foreground">{a.metricLabel}</span>
                {/* On a phone the last columns are off the screen, so the row says it here. */}
                <div className="mt-2 space-y-1 md:hidden">
                  <Status action={a} actionPath={actionPath} onFiled={onFiled} />
                  <Tracked action={a} />
                </div>
              </td>
              <td className={`${TABLE.td} font-mono text-xs`}>@{a.owner}</td>
              <td className={`${TABLE.td} whitespace-nowrap font-mono tabular-nums`}>
                {c.measure(a.baselineText, a.targetText)}
              </td>
              <td className={TABLE.number}>{a.deadlineDays}</td>
              <td className={TABLE.number}>{a.ice.toFixed(1)}</td>
              <td className={`${TABLE.td} ${WIDE_ONLY}`}>
                <Status action={a} actionPath={actionPath} onFiled={onFiled} />
              </td>
              <td className={`${TABLE.td} min-w-36 ${WIDE_ONLY}`}>
                <Tracked action={a} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Turn({ turn, view }: { turn: MeetingTurnView; view: MeetingView }) {
  const { t } = useCopy()
  const c = t.meetings
  return (
    <li className="space-y-1 px-4 py-3">
      <p className="text-xs font-medium text-muted-foreground">
        {turn.name} <span className="font-mono">@{turn.handle}</span>
      </p>
      {turn.state === 'done' ? (
        <Cited text={turn} view={view} />
      ) : (
        <p className="text-sm text-warning">
          {turn.state === 'timed_out'
            ? c.turnStates.timedOut(turn.error ?? '')
            : c.turnStates.refused(turn.error ?? '')}
        </p>
      )}
    </li>
  )
}

function PackTable({ view }: { view: MeetingView }) {
  const { t } = useCopy()
  const c = t.meetings
  return (
    <div className="overflow-x-auto">
      <table aria-label={c.pack} className={TABLE.table}>
        <thead className={TABLE.head}>
          <tr>
            <th className={TABLE.th}>{c.fact}</th>
            <th className={`${TABLE.th} text-right`}>{c.value}</th>
            <th className={TABLE.th}>{c.period}</th>
            <th className={TABLE.th}>{c.source}</th>
          </tr>
        </thead>
        <tbody>
          {view.pack.facts.map((f) => (
            <tr key={f.id} className={TABLE.row}>
              <td className={TABLE.td}>
                <span className="block">{f.label}</span>
                <span className="block font-mono text-[11px] text-muted-foreground">
                  {f.id}
                  {f.trackable ? ` · ${c.trackable}` : ''}
                  {f.stale ? ` · ${c.stale}` : ''}
                </span>
              </td>
              <td className={TABLE.number}>{f.text}</td>
              <td className={`${TABLE.td} whitespace-nowrap font-mono text-xs`}>
                {f.periodFrom === f.periodTo ? f.periodTo : `${f.periodFrom} · ${f.periodTo}`}
              </td>
              <td className={`${TABLE.td} text-xs`}>{f.source}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function MeetingDetail({ projectId, meetingId }: { projectId: string; meetingId: string }) {
  const { t, language } = useCopy()
  const c = t.meetings
  const [live, setLive] = useState(true)
  const read = useResource<MeetingView>(`/api/projects/${projectId}/meetings/${meetingId}`, {
    everyMs: live ? 4_000 : 120_000,
  })
  const view = read.data
  const active = view ? isActive(view.meeting.state) : true
  useEffect(() => setLive(active), [active])

  if (read.error && !view) {
    return <Alert intent="destructive" title={c.loadError} description={read.error} />
  }
  if (!view) return <Quiet role="status">{c.loading}</Quiet>
  const { meeting } = view
  const cost = meeting.costUnknown
    ? c.costUnknown
    : c.cost(
        new Intl.NumberFormat(language, {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 2,
        }).format(meeting.costUsd),
      )
  return (
    <div className={STACK}>
      <Surface
        title={c.agendas[meeting.agenda]}
        icon={UsersRound}
        lede={c.ledBy(meeting.convener, dateTime(meeting.createdAt, language))}
        action={<StateTag state={meeting.state} />}
      >
        <Stats
          items={[
            {
              label: c.participants,
              value: view.participants.map((p) => `@${p.handle}`).join(' '),
            },
            { label: c.calls(meeting.callsUsed, meeting.callBudget), value: cost },
          ]}
        />
        {meeting.context ? (
          <p className="border-t border-border px-4 py-3 text-sm whitespace-pre-wrap">
            {meeting.context}
          </p>
        ) : null}
      </Surface>

      {meeting.state === 'failed' ? (
        <Alert intent="destructive" title={c.failedTitle} description={meeting.error ?? ''} />
      ) : null}
      {active ? <Quiet role="status">{c.inSession}</Quiet> : null}

      {meeting.summary ? (
        <Surface title={c.summary} padded>
          <Cited text={meeting.summary} view={view} />
        </Surface>
      ) : null}

      {view.actions.length > 0 ? (
        <Surface title={c.actions}>
          <ActionsTable
            actions={view.actions}
            actionPath={(id) => `/api/projects/${projectId}/meetings/${meetingId}/actions/${id}`}
            onFiled={() => void read.reload()}
          />
        </Surface>
      ) : null}

      {view.rounds.map((r) => (
        <Surface key={r.round} title={c.rounds[r.round]}>
          <ul className="divide-y divide-border">
            {r.turns.map((turn) => (
              <Turn key={turn.handle} turn={turn} view={view} />
            ))}
          </ul>
        </Surface>
      ))}

      <Surface title={c.pack}>
        {view.pack.facts.length > 0 ? <PackTable view={view} /> : null}
        {view.pack.missing.length > 0 ? (
          <div className="border-t border-border px-4 py-3">
            <p className="text-xs font-medium text-muted-foreground">{c.missingTitle}</p>
            <ul className="mt-1 space-y-0.5 text-sm">
              {view.pack.missing.map((m) => (
                <li key={m.source}>{c.missing(m.source, m.reason)}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </Surface>
    </div>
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
          <MeetingDetail key={current} projectId={projectId} meetingId={current} />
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
