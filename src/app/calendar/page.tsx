import { Alert, Button, Input } from '@getloopscale/ui'
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react'
import { useState, type DragEvent, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'

import { MOVABLE, type CalendarItem } from '../../shared/panel'
import { ChannelTag, STATUS_TONE, StatusBadge } from '../components/drafts'
import { PageHeader, Pane, Quiet, Surface, TONE_DOT, Workbench } from '../components/ui/Surface'
import { ApiError, post } from '../lib/api'
import {
  dayKey,
  fromDayKey,
  fromLocalInput,
  moveToDay,
  periodOf,
  sameDay,
  shiftPeriod,
  toLocalInput,
  type CalendarView,
} from '../lib/calendar'
import { useCopy, type Language } from '../lib/copy'
import { dateTime, timeOfDay } from '../lib/format'
import { useResource } from '../lib/live'
import { announceQueueChange } from '../lib/queue'
import { useWidth } from '../lib/media'

/** A month cell shows this many cards; the rest are behind "+n more", which opens that week. */
export const MONTH_CELL_ITEMS = 3

const DRAG_TYPE = 'application/x-loopgtm-card'

const movable = (item: CalendarItem) => MOVABLE.includes(item.status)

/** The cards of a period by local day, in the order the server sent them (by time). */
export function byDay(items: CalendarItem[]): Map<string, CalendarItem[]> {
  const days = new Map<string, CalendarItem[]>()
  for (const item of items) {
    const key = dayKey(new Date(item.at))
    days.set(key, [...(days.get(key) ?? []), item])
  }
  return days
}

/** The name of a period: the month and year, or the first and last day of a week. */
function periodName(view: CalendarView, anchor: Date, days: Date[], language: Language) {
  if (view === 'month') {
    return new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' }).format(anchor)
  }
  const format = new Intl.DateTimeFormat(language, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  return format.formatRange(days[0]!, days.at(-1)!)
}

/** One card in a day: its time, channel and status; a button that opens it, and a thing to drag. */
function Chip({
  item,
  selected,
  onOpen,
  brief = false,
}: {
  item: CalendarItem
  selected: boolean
  onOpen: (id: string) => void
  /** Two lines of text, for a month cell; the week and the agenda have room for more. */
  brief?: boolean
}) {
  const { t, language } = useCopy()
  const canMove = movable(item)
  return (
    <button
      type="button"
      draggable={canMove}
      onDragStart={(e: DragEvent) => {
        e.dataTransfer.setData(DRAG_TYPE, item.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={() => onOpen(item.id)}
      aria-pressed={selected}
      className={`flex w-full min-w-0 flex-col gap-0.5 rounded-md border px-1.5 py-1 text-left text-[12px] transition-colors focus-visible:outline-2 focus-visible:outline-ring ${selected ? 'border-ring bg-muted' : 'border-border bg-background hover:bg-muted/60'} ${canMove ? 'cursor-grab' : ''}`}
    >
      {/* Time and channel on one line, the text below: a grid column is too narrow for all three. */}
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          aria-hidden
          className={`size-2 shrink-0 rounded-full ${TONE_DOT[STATUS_TONE[item.status]]}`}
        />
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {timeOfDay(new Date(item.at), language)}
        </span>
        <ChannelTag channel={item.channel} />
      </span>
      <span
        className={`min-w-0 break-words leading-snug ${brief ? 'line-clamp-2' : 'line-clamp-6'}`}
      >
        {item.title ?? item.body}
      </span>
      <span className="sr-only">{t.draftStatus[item.status]}</span>
    </button>
  )
}

/** One day of the grid: its number, its cards, and a place to drop a card on. */
function DayCell({
  day,
  items,
  outside,
  today,
  limit,
  selected,
  onOpen,
  onDrop,
  onMore,
}: {
  day: Date
  items: CalendarItem[]
  outside: boolean
  today: boolean
  limit?: number
  selected: string | null
  onOpen: (id: string) => void
  onDrop: (id: string, day: Date) => void
  onMore: (day: Date) => void
}) {
  const { t, language } = useCopy()
  const [over, setOver] = useState(false)
  const shown = limit === undefined ? items : items.slice(0, limit)
  const hidden = items.length - shown.length
  const name = new Intl.DateTimeFormat(language, { dateStyle: 'full' }).format(day)
  return (
    <li
      aria-label={name}
      data-day={dayKey(day)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const id = e.dataTransfer.getData(DRAG_TYPE)
        if (id) onDrop(id, day)
      }}
      className={`flex min-h-28 min-w-0 flex-col gap-1 p-1.5 ${outside ? 'bg-muted/30' : 'bg-card'} ${over ? 'outline-2 -outline-offset-2 outline-ring' : ''}`}
    >
      <span
        className={`self-start rounded px-1 font-mono text-[11px] tabular-nums ${today ? 'bg-primary font-semibold text-primary-foreground' : outside ? 'text-muted-foreground/70' : 'text-muted-foreground'}`}
      >
        {day.getDate()}
      </span>
      {shown.map((item) => (
        <Chip
          key={item.id}
          item={item}
          selected={item.id === selected}
          onOpen={onOpen}
          brief={limit !== undefined}
        />
      ))}
      {hidden > 0 ? (
        <Button
          variant="link"
          size="sm"
          type="button"
          onClick={() => onMore(day)}
          className="self-start px-1 text-[11px] text-muted-foreground"
        >
          {t.calendar.more(hidden)}
        </Button>
      ) : null}
    </li>
  )
}

/** The week or month as a grid of seven columns, Monday first. */
function Grid(props: {
  view: CalendarView
  anchor: Date
  days: Date[]
  items: Map<string, CalendarItem[]>
  selected: string | null
  onOpen: (id: string) => void
  onDrop: (id: string, day: Date) => void
  onMore: (day: Date) => void
}) {
  const { t, language } = useCopy()
  const weekday = new Intl.DateTimeFormat(language, { weekday: 'short' })
  const now = new Date()
  return (
    <Surface label={t.calendar.days}>
      <div aria-hidden className="grid grid-cols-7 border-b border-border bg-muted/40">
        {props.days.slice(0, 7).map((day) => (
          <span
            key={dayKey(day)}
            className="px-2 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground"
          >
            {weekday.format(day)}
          </span>
        ))}
      </div>
      <ul className="grid grid-cols-7 gap-px bg-border">
        {props.days.map((day) => (
          <DayCell
            key={dayKey(day)}
            day={day}
            items={props.items.get(dayKey(day)) ?? []}
            outside={props.view === 'month' && day.getMonth() !== props.anchor.getMonth()}
            today={sameDay(day, now)}
            limit={props.view === 'month' ? MONTH_CELL_ITEMS : undefined}
            selected={props.selected}
            onOpen={props.onOpen}
            onDrop={props.onDrop}
            onMore={props.onMore}
          />
        ))}
      </ul>
    </Surface>
  )
}

/** On a phone: only the days that have cards, one under the other, each card a full row. */
function Agenda({
  days,
  items,
  selected,
  onOpen,
}: {
  days: Date[]
  items: Map<string, CalendarItem[]>
  selected: string | null
  onOpen: (id: string) => void
}) {
  const { t, language } = useCopy()
  const busy = days.filter((day) => (items.get(dayKey(day))?.length ?? 0) > 0)
  const name = new Intl.DateTimeFormat(language, { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <Surface label={t.calendar.days}>
      {busy.length === 0 ? (
        <Quiet>{t.calendar.empty}</Quiet>
      ) : (
        <ul className="divide-y divide-border">
          {busy.map((day) => (
            <li key={dayKey(day)} aria-label={name.format(day)} className="space-y-1.5 px-4 py-3">
              <p className="text-xs font-medium text-muted-foreground">{name.format(day)}</p>
              {items.get(dayKey(day))!.map((item) => (
                <Chip key={item.id} item={item} selected={item.id === selected} onOpen={onOpen} />
              ))}
            </li>
          ))}
        </ul>
      )}
    </Surface>
  )
}

/** The card the owner opened: what it says, where it went, and the form that moves it to another time. */
function Detail({
  item,
  onMove,
  onClose,
}: {
  item: CalendarItem
  onMove: (id: string, at: Date) => Promise<void>
  onClose: () => void
}) {
  const { t, language } = useCopy()
  const [value, setValue] = useState(toLocalInput(new Date(item.at)))
  const [busy, setBusy] = useState(false)
  const at = fromLocalInput(value)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!at) return
    setBusy(true)
    try {
      await onMove(item.id, at)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Surface
      title={t.calendar.detail}
      icon={CalendarDays}
      action={
        <Button size="sm" variant="ghost" aria-label={t.calendar.close} onClick={onClose}>
          <X aria-hidden className="size-4" />
        </Button>
      }
    >
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <ChannelTag channel={item.channel} />
          <StatusBadge status={item.status} />
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">{t.calendar.at}</dt>
          <dd>{dateTime(item.at, language)}</dd>
          <dt className="text-muted-foreground">{t.calendar.agent}</dt>
          <dd className="font-mono">{item.agent}</dd>
        </dl>
        {item.title ? <h3 className="text-sm font-semibold">{item.title}</h3> : null}
        <p className="whitespace-pre-wrap text-sm">{item.body}</p>
        {item.externalUrl ? (
          <a
            href={item.externalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm underline underline-offset-2"
          >
            <ExternalLink aria-hidden className="size-3.5" />
            {t.calendar.openPost}
          </a>
        ) : null}
        {movable(item) ? (
          <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-2">
            <label className="min-w-52 flex-1 text-sm">
              <span>{t.calendar.moveTo}</span>
              <Input
                type="datetime-local"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="mt-1 w-full"
              />
            </label>
            <Button
              type="submit"
              size="sm"
              disabled={busy || !at || at.getTime() === new Date(item.at).getTime()}
            >
              {t.calendar.move}
            </Button>
          </form>
        ) : (
          <p className="text-xs text-muted-foreground">{t.calendar.cannotMove}</p>
        )}
      </div>
    </Surface>
  )
}

/** The scheduled and published cards by day, in a month or a week, with a way to move each one. */
export default function CalendarPage() {
  const { t, language } = useCopy()
  const width = useWidth()
  const [params, setParams] = useSearchParams()
  const view: CalendarView = params.get('view') === 'week' ? 'week' : 'month'
  const anchor = fromDayKey(params.get('day')) ?? new Date()
  const selected = params.get('card')
  const { from, to, days } = periodOf(view, anchor)
  const path = `/api/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`
  const calendar = useResource<CalendarItem[]>(path, { everyMs: 30_000 })
  const [moveError, setMoveError] = useState<string>()

  const items = byDay(calendar.data ?? [])
  const open = calendar.data?.find((item) => item.id === selected)

  const go = (next: { view?: CalendarView; day?: Date; card?: string | null }) =>
    setParams(
      (current) => {
        const out = new URLSearchParams(current)
        if (next.view) out.set('view', next.view)
        if (next.day) out.set('day', dayKey(next.day))
        if (next.card === null) out.delete('card')
        else if (next.card) out.set('card', next.card)
        return out
      },
      { replace: true },
    )

  async function move(id: string, at: Date) {
    setMoveError(undefined)
    try {
      await post(`/api/queue/${id}/reschedule`, { at: at.toISOString() })
    } catch (e) {
      setMoveError(e instanceof ApiError || e instanceof Error ? e.message : String(e))
    } finally {
      await calendar.refresh()
      announceQueueChange()
    }
  }

  const dropOn = (id: string, day: Date) => {
    const item = calendar.data?.find((i) => i.id === id)
    if (!item || sameDay(new Date(item.at), day)) return
    void move(id, moveToDay(new Date(item.at), day))
  }

  const toolbar = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div role="group" aria-label={t.calendar.view} className="flex rounded-md bg-muted p-0.5">
        {(['month', 'week'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => go({ view: v })}
            className={`rounded px-3 py-1 text-[13px] font-medium ${view === v ? 'bg-background text-foreground shadow-sm' : 'text-foreground/60 hover:text-foreground'}`}
          >
            {t.calendar[v]}
          </button>
        ))}
      </div>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t.calendar.previous}
        onClick={() => go({ day: shiftPeriod(view, anchor, -1) })}
      >
        <ChevronLeft aria-hidden className="size-4" />
      </Button>
      <Button size="sm" variant="secondary" onClick={() => go({ day: new Date() })}>
        {t.calendar.today}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t.calendar.next}
        onClick={() => go({ day: shiftPeriod(view, anchor, 1) })}
      >
        <ChevronRight aria-hidden className="size-4" />
      </Button>
      <h2 aria-live="polite" className="text-sm font-semibold first-letter:uppercase">
        {periodName(view, anchor, days, language)}
      </h2>
      {width !== 'compact' ? (
        <span className="text-xs text-muted-foreground">{t.calendar.dragHint}</span>
      ) : null}
    </div>
  )

  const detail = open ? (
    <Detail
      key={`${open.id}:${open.at}`}
      item={open}
      onMove={move}
      onClose={() => go({ card: null })}
    />
  ) : null

  const errors = (
    <>
      {calendar.error ? (
        <Alert intent="destructive" title={t.calendar.loadError} description={calendar.error} />
      ) : null}
      {moveError ? (
        <Alert
          intent="destructive"
          title={t.calendar.moveError}
          description={moveError}
          onDismiss={() => setMoveError(undefined)}
        />
      ) : null}
    </>
  )

  const body = !calendar.data ? (
    calendar.error ? null : (
      <Surface label={t.calendar.days}>
        <Quiet>{t.calendar.loading}</Quiet>
      </Surface>
    )
  ) : width === 'compact' ? (
    <Agenda days={days} items={items} selected={selected} onOpen={(id) => go({ card: id })} />
  ) : (
    <Grid
      view={view}
      anchor={anchor}
      days={days}
      items={items}
      selected={selected}
      onOpen={(id) => go({ card: id })}
      onDrop={dropOn}
      onMore={(day) => go({ view: 'week', day })}
    />
  )

  return (
    <Workbench
      columns="grid-cols-[minmax(0,1fr)_340px]"
      header={
        <>
          <PageHeader title={t.calendar.heading} lede={t.calendar.lede} />
          {toolbar}
        </>
      }
    >
      <Pane>
        {errors}
        {width === 'expanded' ? null : detail}
        {body}
      </Pane>
      {width === 'expanded' ? (
        <Pane>
          {detail ?? (
            <Surface title={t.calendar.detail} icon={CalendarDays}>
              <Quiet>{t.calendar.pick}</Quiet>
            </Surface>
          )}
        </Pane>
      ) : null}
    </Workbench>
  )
}
