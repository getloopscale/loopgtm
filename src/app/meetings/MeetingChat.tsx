/**
 * One meeting as a live chat: the stage bar, the thread of bot messages, idea cards and the owner's
 * own messages, the composer, and a rail with the numbers cited, the actions taking shape and the
 * cost. The page polls the meeting every few seconds while it runs.
 */
import { Avatar, Alert, Button, Table, Textarea } from '@getloopscale/ui'
import { BotFace } from 'loopzero-ui/bot-face'
import { MetaLine } from 'loopzero-ui/meta-line'
import { Check, ThumbsDown, ThumbsUp } from 'lucide-react'
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react'

import {
  ACTIVE_MEETING_STATES,
  MEETING_STAGES,
  OWNER_MESSAGE_MAX,
  mentionsIn,
  type CitedView,
  type MeetingActionView,
  type MeetingListItem,
  type MeetingView,
  type ThreadIdea,
  type ThreadItem,
} from '../../shared/meetings'
import { botFace } from '../../shared/bot-look'
import { AnalyzedAnswerView, type CitedText } from '../components/AnalyzedAnswer'
import { Quiet, Surface } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'
import { announceQueueChange } from '../lib/queue'

const isActive = (state: MeetingListItem['state']) => ACTIVE_MEETING_STATES.includes(state)

export function StateTag({ state }: { state: MeetingListItem['state'] }) {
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
      <Table aria-label={c.actions}>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{c.action}</Table.HeaderCell>
            <Table.HeaderCell>{c.owner}</Table.HeaderCell>
            <Table.HeaderCell>{c.measureHead}</Table.HeaderCell>
            <Table.HeaderCell align="right">{c.deadline}</Table.HeaderCell>
            <Table.HeaderCell align="right">{c.ice}</Table.HeaderCell>
            <Table.HeaderCell className={WIDE_ONLY}>{c.status}</Table.HeaderCell>
            <Table.HeaderCell className={WIDE_ONLY}>{c.tracked}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {actions.map((a) => (
            <Table.Row key={a.id} id={`action-${a.id}`} className="align-top">
              <Table.Cell className="min-w-56">
                <span className="block font-medium">{a.title}</span>
                <span className="block text-xs text-muted-foreground">{a.metricLabel}</span>
                {/* On a phone the last columns are off the screen, so the row says it here. */}
                <div className="mt-2 space-y-1 md:hidden">
                  <Status action={a} actionPath={actionPath} onFiled={onFiled} />
                  <Tracked action={a} />
                </div>
              </Table.Cell>
              <Table.Cell className="font-mono text-xs">@{a.owner}</Table.Cell>
              <Table.Cell numeric className="whitespace-nowrap">
                {c.measure(a.baselineText, a.targetText)}
              </Table.Cell>
              <Table.Cell align="right" numeric>
                {a.deadlineDays}
              </Table.Cell>
              <Table.Cell align="right" numeric>
                {a.ice.toFixed(1)}
              </Table.Cell>
              <Table.Cell className={WIDE_ONLY}>
                <Status action={a} actionPath={actionPath} onFiled={onFiled} />
              </Table.Cell>
              <Table.Cell className={`min-w-36 ${WIDE_ONLY}`}>
                <Tracked action={a} />
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </div>
  )
}

function PackTable({ view }: { view: MeetingView }) {
  const { t } = useCopy()
  const c = t.meetings
  return (
    <div className="overflow-x-auto">
      <Table aria-label={c.pack}>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{c.fact}</Table.HeaderCell>
            <Table.HeaderCell align="right">{c.value}</Table.HeaderCell>
            <Table.HeaderCell>{c.period}</Table.HeaderCell>
            <Table.HeaderCell>{c.source}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {view.pack.facts.map((f) => (
            <Table.Row key={f.id}>
              <Table.Cell>
                <span className="block">{f.label}</span>
                <span className="block font-mono text-[11px] text-muted-foreground">
                  <MetaLine items={[f.id, f.trackable && c.trackable, f.stale && c.stale]} />
                </span>
              </Table.Cell>
              <Table.Cell align="right" numeric>
                {f.text}
              </Table.Cell>
              <Table.Cell className="whitespace-nowrap font-mono text-xs">
                {f.periodFrom === f.periodTo ? f.periodTo : `${f.periodFrom} – ${f.periodTo}`}
              </Table.Cell>
              <Table.Cell className="text-xs">{f.source}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </div>
  )
}

/** The fact a pointer is on in the chat, so the rail can light it up. */
const HotFact = createContext<{ hot: string | null; setHot: (id: string | null) => void }>({
  hot: null,
  setHot: () => {},
})

const factIdOf = (c: { result: string; at: string; column: string }) =>
  `${c.result}.${c.at}.${c.column}`

/** A cited number in the chat reads as a small chip, as on the table it came from. */
const CHIPS =
  '[&_.cited_a]:rounded-md [&_.cited_a]:border [&_.cited_a]:border-primary/30 [&_.cited_a]:bg-primary/10 [&_.cited_a]:px-1 [&_.cited_a]:font-mono [&_.cited_a]:text-[0.9em] [&_.cited_a]:whitespace-nowrap [&_.cited_a]:text-foreground [&_.cited_a]:no-underline [&_.cited_a:hover]:outline-2 [&_.cited_a:hover]:outline-primary [&_p]:my-0'

/** A text of the meeting, its numbers linked to the pack, its @handles in bold. */
function Cited({ text, view }: { text: CitedView; view: MeetingView }) {
  const { setHot } = useContext(HotFact)
  const handles = view.participants.map((p) => p.handle)
  const answer: CitedText = {
    parts: text.parts.map((part) =>
      part.kind === 'text'
        ? {
            ...part,
            markdown: part.markdown.replace(
              /(^|[\s(])@([a-z][a-z0-9-]{1,23})\b/g,
              (all, before: string, handle: string) =>
                handles.includes(handle) ? `${before}**@${handle}**` : all,
            ),
          }
        : part,
    ),
    citations: text.citations,
    results: view.pack.results,
    charts: [],
    unverified: [],
    language: view.meeting.language,
  }
  function onOver(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return
    const link = event.target.closest('a[href^="#cite-"]')
    const citation = link
      ? text.citations[Number(link.getAttribute('href')?.slice('#cite-'.length))]
      : undefined
    setHot(citation ? factIdOf(citation) : null)
  }
  return (
    <div onMouseOver={onOver} onMouseLeave={() => setHot(null)} className={`min-w-0 ${CHIPS}`}>
      <AnalyzedAnswerView answer={answer} />
    </div>
  )
}

function Face({ handle, view, small }: { handle: string; view: MeetingView; small?: boolean }) {
  const seat = view.participants.findIndex((p) => p.handle === handle)
  const name = view.participants[seat]?.name ?? handle
  const face = view.participants[seat]?.face
  if (face)
    return (
      <BotFace
        look={botFace(face)}
        seed={face.handle}
        size={small ? 20 : 32}
        still
        className="shrink-0"
      />
    )
  // The bot is gone, so its face is too: its first letter stands for it.
  return (
    <Avatar aria-hidden className={small ? 'size-5 text-[10px]' : 'size-8 text-xs'}>
      <Avatar.Fallback delayMs={undefined}>{name.slice(0, 1).toUpperCase()}</Avatar.Fallback>
    </Avatar>
  )
}

function clock(iso: string, language: string) {
  return new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(new Date(iso))
}

const BUBBLE =
  'mt-1 rounded-[4px_14px_14px_14px] border border-border bg-card px-3 py-2 text-sm leading-relaxed'

/** One bot speaking: its face, name, a note and what it said. */
function BotMessage({
  handle,
  name,
  note,
  view,
  children,
}: {
  handle: string
  name: string
  note: React.ReactNode
  view: MeetingView
  children: React.ReactNode
}) {
  return (
    <li className="flex max-w-3xl gap-2.5">
      <Face handle={handle} view={view} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold">
          {name} <span className="ml-1 text-xs font-normal text-muted-foreground">{note}</span>
        </p>
        <div className={BUBBLE}>{children}</div>
      </div>
    </li>
  )
}

/** An idea card, with its target, the reactions of the debate and the owner's dismiss. */
function IdeaCard({
  idea,
  view,
  onDismiss,
}: {
  idea: ThreadIdea
  view: MeetingView
  onDismiss: (idea: ThreadIdea) => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.meetings
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <article
      aria-label={`${c.idea}: ${idea.title}`}
      className={`mt-2 rounded-lg border border-border bg-background px-3 py-2 ${idea.dismissed ? 'opacity-60' : ''}`}
    >
      <div className="flex flex-wrap items-start gap-2">
        <h4 className={`min-w-0 flex-1 font-semibold ${idea.dismissed ? 'line-through' : ''}`}>
          {idea.title}
        </h4>
        {idea.dismissed ? (
          <span className="rounded-full border border-border px-2 text-[11px] text-muted-foreground">
            {c.dismissed}
          </span>
        ) : view.live.canDismiss ? (
          <Button
            size="sm"
            variant="ghost"
            aria-label={c.dismissIdea(idea.title)}
            disabled={busy}
            onClick={() => {
              setBusy(true)
              setError(undefined)
              onDismiss(idea).then(
                () => setBusy(false),
                (e: unknown) => {
                  setBusy(false)
                  setError(e instanceof Error ? e.message : String(e))
                },
              )
            }}
          >
            {c.dismiss}
          </Button>
        ) : null}
      </div>
      <div className={idea.dismissed ? 'line-through' : ''}>
        <Cited text={idea.pitch} view={view} />
      </div>
      {idea.metricLabel && idea.baselineText && idea.targetText ? (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {c.target(idea.metricLabel, idea.baselineText, idea.targetText)}
        </p>
      ) : null}
      {idea.reactions.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {idea.reactions.map((r) => (
            <li
              key={r.handle}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
                r.verdict === 'support'
                  ? 'border-success/40 text-success'
                  : 'border-warning/40 text-warning'
              }`}
            >
              {r.verdict === 'support' ? (
                <ThumbsUp aria-hidden className="size-3" />
              ) : (
                <ThumbsDown aria-hidden className="size-3" />
              )}
              {c.reactions[r.verdict](r.name)}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </article>
  )
}

/** An action of the closing message, with Approve and Skip while its card waits in the queue. */
function ActionCard({
  action,
  actionPath,
  onChanged,
}: {
  action: MeetingActionView
  actionPath: (actionId: string) => string
  onChanged: () => void
}) {
  const { t, language } = useCopy()
  const c = t.meetings
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  function decide(body: { action: 'approve' } | { action: 'skip'; reason: string }) {
    if (!action.draftId) return
    setBusy(true)
    setError(undefined)
    post(`/api/queue/${action.draftId}`, body).then(
      () => {
        setBusy(false)
        announceQueueChange()
        onChanged()
      },
      (e: unknown) => {
        setBusy(false)
        setError(e instanceof Error ? e.message : String(e))
      },
    )
  }
  return (
    <article
      aria-label={action.title}
      className="mt-2 rounded-xl border border-border bg-background px-3 py-2.5"
    >
      <div className="flex items-start gap-2">
        <h4 className="min-w-0 flex-1 font-semibold">
          {action.rank}. {action.title}
        </h4>
        <span className="shrink-0 font-mono text-xs text-muted-foreground">
          {c.ice} {action.ice.toLocaleString(language, { minimumFractionDigits: 1 })}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {c.actionLine(
          action.owner,
          action.metricLabel,
          action.baselineText,
          action.targetText,
          action.deadlineDays,
        )}
      </p>
      {action.state === 'proposed' && action.draftId ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => decide({ action: 'approve' })}>
            {busy ? c.deciding : c.approve}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => decide({ action: 'skip', reason: c.skipReason })}
          >
            {c.skip}
          </Button>
        </div>
      ) : (
        <div className="mt-1.5 space-y-1">
          <Status action={action} actionPath={actionPath} onFiled={onChanged} />
          <Tracked action={action} />
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </article>
  )
}

function Separator({ children, faded }: { children: React.ReactNode; faded?: boolean }) {
  return (
    <li
      className={`flex items-center gap-2.5 text-[11px] tracking-wide text-muted-foreground uppercase before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border ${faded ? 'opacity-60' : ''}`}
    >
      {children}
    </li>
  )
}

/** The owner's text with each bot it names in bold, as the bots' own messages show them. */
function Mentioned({ text, handles }: { text: string; handles: readonly string[] }) {
  const pieces = text.split(/(@[a-z][a-z0-9-]{1,23})/gi)
  return (
    <>
      {pieces.map((piece, i) =>
        handles.includes(piece.slice(1).toLowerCase()) && piece.startsWith('@') ? (
          <b key={i}>{piece}</b>
        ) : (
          piece
        ),
      )}
    </>
  )
}

function ThreadEntry({
  item,
  view,
  actionPath,
  onChanged,
  onDismiss,
}: {
  item: ThreadItem
  view: MeetingView
  actionPath: (actionId: string) => string
  onChanged: () => void
  onDismiss: (idea: ThreadIdea) => Promise<void>
}) {
  const { t, language } = useCopy()
  const c = t.meetings
  switch (item.kind) {
    case 'stage':
      return <Separator>{c.stageHeads[item.stage]}</Separator>
    case 'ended':
      return <Separator>{c.ended}</Separator>
    case 'owner':
      return (
        <li className="ml-auto flex max-w-3xl flex-row-reverse gap-2.5">
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-xs font-bold text-background"
          >
            {c.you.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <p className="text-right text-[13px] font-semibold">
              {c.you}{' '}
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                {clock(item.at, language)}
              </span>
            </p>
            <p className="mt-1 rounded-[14px_4px_14px_14px] bg-foreground px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap text-background">
              <Mentioned text={item.text} handles={item.mentions} />
            </p>
          </div>
        </li>
      )
    case 'missed':
      return (
        <li className="flex max-w-3xl items-center gap-2.5 text-xs text-warning">
          <Face handle={item.handle} view={view} small />
          {item.state === 'timed_out'
            ? c.missed.timedOut(item.name, item.error ?? '')
            : c.missed.refused(item.name, item.error ?? '')}
        </li>
      )
    case 'answer':
      return (
        <BotMessage
          handle={item.handle}
          name={item.name}
          note={<MetaLine items={[c.answering, clock(item.at, language)]} />}
          view={view}
        >
          <Cited text={item.text} view={view} />
        </BotMessage>
      )
    case 'closing':
      return (
        <BotMessage
          handle={item.handle}
          name={item.name}
          note={<MetaLine items={[c.closes, clock(item.at, language)]} />}
          view={view}
        >
          <Cited text={item.text} view={view} />
          {item.actions.map((action) => (
            <ActionCard
              key={action.id}
              action={action}
              actionPath={actionPath}
              onChanged={onChanged}
            />
          ))}
        </BotMessage>
      )
    case 'bot':
      return (
        <BotMessage
          handle={item.handle}
          name={item.name}
          note={clock(item.at, language)}
          view={view}
        >
          {item.replyTo ? (
            <p className="mb-1.5 border-l-[3px] border-border pl-2 text-xs text-muted-foreground">
              {c.replyTo(item.replyTo.byName, item.replyTo.title)}
            </p>
          ) : null}
          {item.text.parts.length > 0 ? <Cited text={item.text} view={view} /> : null}
          {item.ideas.map((idea) => (
            <IdeaCard key={idea.id} idea={idea} view={view} onDismiss={onDismiss} />
          ))}
        </BotMessage>
      )
  }
}

function StageBar({ view }: { view: MeetingView }) {
  const { t } = useCopy()
  const c = t.meetings
  return (
    <ol aria-label={c.stageBar} className="flex flex-wrap gap-1.5 text-xs">
      {MEETING_STAGES.map((stage) => {
        const state = view.live.stages[stage]
        const tone =
          state === 'done'
            ? 'border-success/40 text-success'
            : state === 'current'
              ? 'border-foreground bg-foreground text-background'
              : state === 'skipped'
                ? 'border-border text-muted-foreground line-through'
                : 'border-border text-muted-foreground'
        return (
          <li
            key={stage}
            data-state={state}
            aria-current={state === 'current' ? 'step' : undefined}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 ${tone}`}
          >
            {state === 'done' ? <Check aria-hidden className="size-3" /> : null}
            {c.stages[stage]}
            <span className="sr-only"> ({c.stageStates[state]})</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Where the owner writes. A message with an @handle asks that bot; the questions are counted. */
function Composer({
  view,
  base,
  onChanged,
}: {
  view: MeetingView
  base: string
  onChanged: () => void
}) {
  const { t } = useCopy()
  const c = t.meetings
  const { live } = view
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<'send' | 'end' | null>(null)
  const [error, setError] = useState<string>()
  if (!live.open) {
    return (
      <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
        {c.closedComposer}
      </p>
    )
  }
  const handles = view.participants.map((p) => p.handle)
  const asks = mentionsIn(text, handles).length > 0
  const blocked = asks && live.questionsLeft === 0
  function act(kind: 'send' | 'end', path: string, body?: unknown) {
    setBusy(kind)
    setError(undefined)
    post(path, body).then(
      () => {
        setBusy(null)
        if (kind === 'send') setText('')
        onChanged()
      },
      (e: unknown) => {
        setBusy(null)
        setError(e instanceof Error ? e.message : String(e))
      },
    )
  }
  function send(event: FormEvent) {
    event.preventDefault()
    const said = text.trim()
    if (!said || busy || blocked) return
    act('send', `${base}/messages`, { text: said })
  }
  return (
    <form
      onSubmit={send}
      className="border-t border-border bg-card px-4 pt-3 pb-3 lg:sticky lg:bottom-0"
    >
      <div className="flex items-end gap-2">
        <Textarea
          aria-label={c.composer}
          placeholder={c.composerHint}
          value={text}
          maxLength={OWNER_MESSAGE_MAX}
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) send(e)
          }}
          className="max-h-40 min-h-10 min-w-0 flex-1 resize-y"
        />
        <Button type="submit" disabled={!text.trim() || busy !== null || blocked}>
          {busy === 'send' ? c.sending : c.send}
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {live.questionsLeft > 0
          ? view.participants.map((p) => (
              <Button
                variant="secondary"
                size="sm"
                key={p.handle}
                type="button"
                onClick={() =>
                  setText((now) => `${now}${now && !now.endsWith(' ') ? ' ' : ''}@${p.handle} `)
                }
              >
                {c.askChip(p.handle)}
              </Button>
            ))
          : null}
        {live.endRequested ? (
          <span>{c.endRequested}</span>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={busy !== null}
            onClick={() => act('end', `${base}/end`)}
          >
            {busy === 'end' ? c.ending : c.endNow}
          </Button>
        )}
        <span role="status">
          {blocked ? c.noQuestionsLeft : c.questionsLeft(live.questionsLeft, live.questionsMax)}
        </span>
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}

function RailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-border px-4 py-3 last:border-b-0">
      <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  )
}

function Rail({
  view,
  shown,
  onShow,
}: {
  view: MeetingView
  shown: 'numbers' | 'actions' | null
  onShow: (what: 'numbers' | 'actions') => void
}) {
  const { t, language } = useCopy()
  const c = t.meetings
  const { hot } = useContext(HotFact)
  const { meeting, live } = view
  const facts = view.cited.flatMap((id) => view.pack.facts.filter((f) => f.id === id))
  const share = meeting.callBudget > 0 ? Math.min(1, meeting.callsUsed / meeting.callBudget) : 0
  const cost = meeting.costUnknown
    ? c.costUnknown
    : c.cost(
        new Intl.NumberFormat(language, {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 2,
        }).format(meeting.costUsd),
      )
  const tokens = c.tokens(
    new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(
      meeting.inputTokens + meeting.outputTokens,
    ),
  )
  return (
    <aside
      aria-label={c.thread}
      className="self-start rounded-2xl border border-border bg-card lg:sticky lg:top-4"
    >
      <RailSection title={c.onTable(view.pack.facts.length)}>
        {facts.length === 0 ? (
          <p className="text-xs text-muted-foreground">{c.noneCited}</p>
        ) : (
          <ul className="space-y-0.5">
            {facts.map((f) => (
              <li
                key={f.id}
                data-hot={hot === f.id ? 'true' : undefined}
                className={`flex justify-between gap-2 rounded-md px-2 py-1 text-[12.5px] ${hot === f.id ? 'bg-primary/15 outline outline-primary/40' : ''}`}
              >
                <span className="min-w-0 break-words">{f.label}</span>
                <b className="shrink-0 font-mono tabular-nums">{f.text}</b>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{c.citedHelp}</p>
        <Button
          size="sm"
          variant="ghost"
          className="mt-1 px-0"
          aria-expanded={shown === 'numbers'}
          onClick={() => onShow('numbers')}
        >
          {c.allNumbers}
        </Button>
      </RailSection>
      <RailSection title={view.actions.length > 0 ? c.finalActions : c.shaping}>
        {view.actions.length > 0 ? (
          <ul className="divide-y divide-dashed divide-border">
            {view.actions.map((a) => (
              <li key={a.id} className="py-1.5 text-[12.5px]">
                {a.rank}. {a.title}{' '}
                <span className="rounded-full border border-border px-1.5 text-[11px] text-muted-foreground">
                  {c.actionStates[a.state]}
                </span>
              </li>
            ))}
          </ul>
        ) : view.shaping.length > 0 ? (
          <ul className="divide-y divide-dashed divide-border">
            {view.shaping.map((idea) => (
              <li
                key={idea.id}
                className={`py-1.5 text-[12.5px] ${idea.dismissed ? 'text-muted-foreground line-through' : ''}`}
              >
                {idea.title}{' '}
                {idea.support > 0 ? (
                  <span className="mr-1 rounded-full border border-success/40 px-1.5 text-[11px] text-success">
                    {c.supports(idea.support)}
                  </span>
                ) : null}
                {idea.challenge > 0 ? (
                  <span className="rounded-full border border-warning/40 px-1.5 text-[11px] text-warning">
                    {c.challenges(idea.challenge)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{c.noShaping}</p>
        )}
        {view.actions.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            className="mt-1 px-0"
            aria-expanded={shown === 'actions'}
            onClick={() => onShow('actions')}
          >
            {c.allActions}
          </Button>
        ) : null}
      </RailSection>
      <RailSection title={c.costHead}>
        <p className="text-xs text-muted-foreground">
          <MetaLine items={[c.calls(meeting.callsUsed, meeting.callBudget), tokens, cost]} />
        </p>
        <div
          role="meter"
          aria-label={c.calls(meeting.callsUsed, meeting.callBudget)}
          aria-valuemin={0}
          aria-valuemax={meeting.callBudget}
          aria-valuenow={meeting.callsUsed}
          className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <span className="block h-full bg-primary" style={{ width: `${share * 100}%` }} />
        </div>
      </RailSection>
      <RailSection title={c.yourQuestions}>
        <p className="text-xs text-muted-foreground">
          {c.questionsCount(live.questionsLeft, live.questionsMax)}
        </p>
      </RailSection>
    </aside>
  )
}

/** One meeting, live while it runs: the chat on the left, the rail on the right. */
export function MeetingChat({ projectId, meetingId }: { projectId: string; meetingId: string }) {
  const { t } = useCopy()
  const c = t.meetings
  const base = `/api/projects/${projectId}/meetings/${meetingId}`
  const [live, setLive] = useState(true)
  const read = useResource<MeetingView>(base, { everyMs: live ? 3_000 : 120_000 })
  const view = read.data
  const active = view ? isActive(view.meeting.state) : true
  useEffect(() => setLive(active), [active])

  if (read.error && !view) {
    return <Alert intent="destructive" title={c.loadError} description={read.error} />
  }
  if (!view) return <Quiet role="status">{c.loading}</Quiet>
  return <MeetingRoom view={view} base={base} onChanged={() => void read.reload()} />
}

/**
 * A meeting as its page draws it, from a view already read. `thread` draws only the chat, with no
 * composer, rail or tables, which is how the film scenes show a meeting.
 */
export function MeetingRoom({
  view,
  base,
  onChanged,
  only,
}: {
  view: MeetingView
  base: string
  onChanged: () => void
  only?: 'thread'
}) {
  const { t, language } = useCopy()
  const c = t.meetings
  const [hot, setHot] = useState<string | null>(null)
  const [shown, setShown] = useState<'numbers' | 'actions' | null>(null)
  const { meeting } = view
  const active = isActive(meeting.state)
  const reload = onChanged
  const actionPath = (id: string) => `${base}/actions/${id}`
  const dismiss = async (idea: ThreadIdea) => {
    await post(`${base}/ideas/${idea.id}/dismiss`)
    reload()
  }
  const show = (what: 'numbers' | 'actions') => setShown((now) => (now === what ? null : what))

  return (
    <HotFact.Provider value={{ hot, setHot }}>
      <div
        className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${only ? '' : 'lg:grid-cols-[minmax(0,1fr)_300px]'}`}
      >
        <section
          aria-label={c.thread}
          className="flex min-w-0 flex-col rounded-2xl border border-border bg-card/40"
        >
          <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-card px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold">{c.agendas[meeting.agenda]}</h2>
              <p className="text-xs text-muted-foreground">
                <MetaLine
                  items={[
                    c.ledBy(meeting.convener, dateTime(meeting.createdAt, language)),
                    active && c.live,
                  ]}
                />
              </p>
            </div>
            <StageBar view={view} />
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {active ? null : <StateTag state={meeting.state} />}
              {view.participants.map((p) => (
                <span key={p.handle} title={`${p.name} @${p.handle}`} className="relative">
                  <Face handle={p.handle} view={view} />
                  {active ? (
                    <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-card bg-success" />
                  ) : null}
                </span>
              ))}
            </div>
          </header>
          {meeting.context ? (
            <p className="border-b border-border px-4 py-2 text-sm whitespace-pre-wrap text-muted-foreground">
              {meeting.context}
            </p>
          ) : null}
          {meeting.state === 'failed' ? (
            <div className="px-4 pt-3">
              <Alert intent="destructive" title={c.failedTitle} description={meeting.error ?? ''} />
            </div>
          ) : null}
          <ol className="flex flex-1 flex-col gap-3.5 px-4 py-4">
            {view.thread.map((item) => (
              <ThreadEntry
                key={item.key}
                item={item}
                view={view}
                actionPath={actionPath}
                onChanged={reload}
                onDismiss={dismiss}
              />
            ))}
            {view.live.typing.map((who) => (
              <li
                key={who.handle}
                role="status"
                className="flex items-center gap-2 text-[12.5px] text-muted-foreground"
              >
                <Face handle={who.handle} view={view} small />
                {c.typing(who.name)}
                <span aria-hidden className="inline-flex gap-1">
                  {[0, 150, 300].map((delay) => (
                    <i
                      key={delay}
                      className="size-1.5 animate-pulse rounded-full bg-muted-foreground"
                      style={{ animationDelay: `${delay}ms` }}
                    />
                  ))}
                </span>
              </li>
            ))}
          </ol>
          {only ? null : <Composer view={view} base={base} onChanged={reload} />}
        </section>
        {only ? null : <Rail view={view} shown={shown} onShow={show} />}
      </div>
      {shown === 'numbers' ? (
        <Surface
          title={c.pack}
          action={
            <Button size="sm" variant="ghost" onClick={() => setShown(null)}>
              {c.hideTable}
            </Button>
          }
        >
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
      ) : null}
      {shown === 'actions' ? (
        <Surface
          title={c.actions}
          action={
            <Button size="sm" variant="ghost" onClick={() => setShown(null)}>
              {c.hideTable}
            </Button>
          }
        >
          <ActionsTable actions={view.actions} actionPath={actionPath} onFiled={reload} />
        </Surface>
      ) : null}
    </HotFact.Provider>
  )
}
