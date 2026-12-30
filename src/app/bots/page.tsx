import { Alert, Badge, Button, Textarea } from '@getloopscale/ui'
import { BotFace, type BotFaceMood } from 'loopzero-ui/bot-face'
import { MetaLine } from 'loopzero-ui/meta-line'
import {
  CalendarClock,
  ChevronLeft,
  Maximize2,
  MonitorPlay,
  Plus,
  ScrollText,
  Send,
  X,
} from 'lucide-react'
import { Markdown } from 'loopzero-ui/markdown'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useSearchParams } from 'react-router'

import type {
  BotMessageView,
  BotRoutineView,
  BotRoutinesView,
  BotView,
  BotsView,
  ProjectView,
} from '../../shared/panel'
import { isAnalyst } from '../../shared/analysis'
import { type BotDoing, DOING_FACE, type TeamDoing } from '../../shared/bot-doing'
import { botFace } from '../../shared/bot-look'
import { splitChoices } from '../../shared/choices'
import { WEEKLY_REPORT_SCHEDULE } from '../../shared/report'
import { addressedBot } from '../../shared/handles'
import { AnalyzedAnswer } from '../components/AnalyzedAnswer'
import { ProjectScope } from '../components/ProjectScope'
import { ScheduleFields } from '../components/ScheduleFields'
import { PageHeader, Quiet, Surface } from '../components/ui/Surface'
import { ApiError, del, patch, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'
import { useWidth } from '../lib/media'
import { telegramAnchor } from '../setup/TelegramGroups'
import {
  browserTimeZone,
  cronOf,
  describeSchedule,
  type Preset,
  type PresetKind,
} from '../lib/schedule'
import { BotComputer, BotScreen, screenOn, useComputer } from './BotComputer'
import { BotProfile } from './BotProfile'
import { NewBotDialog } from './NewBotDialog'
import { TeamRulesDialog } from './TeamRulesDialog'

const ROUTINE_KINDS: readonly PresetKind[] = ['daily', 'weekdays', 'weekly', 'custom']

/** The first line of a message, without markdown marks or link addresses, for the team list. */
function previewOf(text: string) {
  const line =
    splitChoices(text)
      .body.split('\n')
      .find((l) => l.trim() !== '') ?? ''
  return line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The time of a message: the hour today, else the day of the week, else the date. */
function whenOf(iso: string, language: string, now = new Date()) {
  const date = new Date(iso)
  const days = (now.getTime() - date.getTime()) / 86_400_000
  if (date.toDateString() === now.toDateString())
    return date.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })
  if (days < 6) return date.toLocaleDateString(language, { weekday: 'short' })
  return date.toLocaleDateString(language, { day: 'numeric', month: 'short' })
}

/** The sentence of a bot at work: what it is doing when that is known. */
function busyWith(c: ReturnType<typeof useCopy>['t']['bots'], name: string, doing?: BotDoing) {
  return doing ? c.doing[doing](name) : c.thinking(name)
}

/** One bot in the team list: its face, name, newest message and the replies not read yet. */
export function TeamMember({
  bot,
  open,
  working,
  doing,
  onOpen,
}: {
  bot: BotView
  open: boolean
  working: boolean
  /** What it is doing, while it works and the server knows. */
  doing?: BotDoing | undefined
  onOpen: () => void
}) {
  const { t, language } = useCopy()
  const c = t.bots
  const last = bot.lastMessage
  const preview = last
    ? `${last.role === 'owner' ? `${c.you}: ` : ''}${previewOf(last.text)}`
    : bot.role
  const mood: BotFaceMood = !bot.enabled ? 'asleep' : working ? 'thinking' : 'idle'
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={open ? 'true' : undefined}
        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left ${open ? 'bg-muted' : 'hover:bg-muted/60'}`}
      >
        <BotFace
          look={botFace(bot)}
          seed={bot.handle}
          size={44}
          mood={mood}
          activity={working && doing ? DOING_FACE[doing] : undefined}
          className="shrink-0"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-1.5">
            <span className="font-medium">{bot.name}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">@{bot.handle}</span>
            {bot.enabled ? null : <Badge variant="outline">{t.bots.off}</Badge>}
            {last ? (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {whenOf(last.createdAt, language)}
              </span>
            ) : null}
          </span>
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
              {working ? busyWith(c, bot.name, doing) : preview}
            </span>
            {bot.unread > 0 && !open ? (
              <span
                aria-label={c.unread(bot.unread)}
                className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground"
              >
                {bot.unread}
              </span>
            ) : null}
          </span>
        </span>
      </button>
    </li>
  )
}

/** How long the newest answer takes to appear, letter by letter. */
function revealMs(length: number) {
  return Math.min(1800, Math.max(500, length * 6))
}
const HAPPY_MS = 1400

/** How often the page asks what the bots are doing, only while one of them is answering. */
const DOING_MS = 1_500
const prefersStill = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

const BOT_TABS = ['chat', 'routines', 'profile', 'computer'] as const
type BotTab = (typeof BOT_TABS)[number]

/** The tab a link names (`?tab=computer`), or none when it names no tab of a bot. */
function tabOf(value: string | null): BotTab | undefined {
  return BOT_TABS.find((tab) => tab === value)
}

/** The conversation with one bot, and the box to write to it. */
function Conversation({
  base,
  bot,
  team,
  working,
  doing,
  onWorking,
  firstMessage,
  welcome,
  onAddressed,
  onRead,
  onDeleted,
  onSaved,
  onBack,
  startTab,
  startExpanded,
}: {
  base: string
  bot: BotView
  team: BotView[]
  working: boolean
  doing?: BotDoing | undefined
  onWorking: (handle: string, working: boolean) => void
  /** A message for this bot typed in another bot's box (`@scout ...`), sent when it opens. */
  firstMessage?: string
  /** The bot was just created: it opens the conversation by greeting the owner. */
  welcome?: boolean
  onAddressed: (handle: string, text: string) => void
  onRead: () => Promise<void>
  onDeleted: () => Promise<void>
  onSaved: () => Promise<void>
  /** On a phone, goes back to the team list. */
  onBack?: () => void
  /** The tab it opens on, when a link named one. */
  startTab?: BotTab
  /** Opens with the bot's screen side by side, as the link a bot sends when it needs the owner. */
  startExpanded?: boolean
}) {
  const { t } = useCopy()
  const c = t.bots
  const path = `${base}/bots/${bot.handle}/messages`
  const history = useResource<{ messages: BotMessageView[] }>(path)
  const [tab, setTab] = useState<BotTab>(startTab ?? 'chat')
  // The conversation and the bot's screen side by side, over the page.
  const [expanded, setExpanded] = useState(startExpanded ?? false)
  const computer = useComputer(base, bot.handle, tab === 'computer' || expanded)
  useEffect(() => {
    if (!expanded) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false)
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', close)
    return () => {
      document.body.style.overflow = overflow
      document.removeEventListener('keydown', close)
    }
  }, [expanded])
  const [text, setText] = useState('')
  const [pending, setPending] = useState<string>()
  // How many messages the conversation had when the pending one was sent: a read during a long answer
  // brings the stored copy back, and from then on that copy is the one shown.
  const [pendingAt, setPendingAt] = useState(0)
  // A new bot writing its greeting, which no message of the owner comes before.
  const [greeting, setGreeting] = useState(false)
  // The last exchange, shown until the next read of the conversation carries it. A greeting has
  // no owner message.
  const [last, setLast] = useState<{ owner?: string; reply: string; before: number }>()
  // How much of the newest answer shows while it is being written out, and the mood after it.
  const [typed, setTyped] = useState<number>()
  const [happy, setHappy] = useState(false)
  const [error, setError] = useState<string>()
  // The connection dropped while the bot was answering: the server goes on and stores the answer,
  // so the conversation waits for a message past this count instead of reporting a failure.
  const [dropped, setDropped] = useState<number>()
  const messages = history.data?.messages ?? []
  const sentFirst = useRef(false)
  const greeted = useRef(false)
  const log = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const busy = pending !== undefined || greeting

  function ask(message: string) {
    const before = messages.length
    setPending(message)
    setPendingAt(before)
    setError(undefined)
    onWorking(bot.handle, true)
    void (async () => {
      try {
        const { reply } = await post<{ reply: string }>(path, { message })
        setLast({ owner: message, reply, before })
        if (!prefersStill()) setTyped(0)
      } catch (e) {
        // An answer from the server is a refusal to show; no answer at all is a dropped connection.
        if (e instanceof ApiError) setError(e.message)
        else setDropped(before + 1)
      } finally {
        setPending(undefined)
        onWorking(bot.handle, false)
        await history.reload()
      }
    })()
  }

  useEffect(() => {
    if (dropped === undefined) return
    if (messages.length > dropped && messages[messages.length - 1]?.role === 'bot') {
      setDropped(undefined)
    }
  }, [dropped, messages])

  // A bot the owner just created speaks first, once, while its conversation is still empty.
  useEffect(() => {
    if (!welcome || greeted.current || !history.data || messages.length > 0) return
    greeted.current = true
    setGreeting(true)
    setError(undefined)
    onWorking(bot.handle, true)
    void (async () => {
      try {
        const { reply } = await post<{ reply: string }>(`${base}/bots/${bot.handle}/welcome`)
        setLast({ reply, before: 0 })
        if (!prefersStill()) setTyped(0)
      } catch (e) {
        // Greeted already, in another tab: the conversation shows that greeting.
        if (!(e instanceof ApiError && e.status === 409)) {
          setError(e instanceof Error ? e.message : String(e))
        }
      } finally {
        setGreeting(false)
        onWorking(bot.handle, false)
        await history.reload()
      }
    })()
  }, [welcome, history.data])

  useEffect(() => {
    if (!firstMessage || sentFirst.current) return
    sentFirst.current = true
    ask(firstMessage)
    // Sent once, when the conversation opens with a message typed for it elsewhere.
  }, [firstMessage])

  // The newest answer is written out letter by letter, then the bot is pleased for a moment.
  useEffect(() => {
    if (typed === undefined || !last) return
    const total = splitChoices(last.reply).body.length
    if (typed >= total) {
      setTyped(undefined)
      setHappy(true)
      const timer = setTimeout(() => setHappy(false), HAPPY_MS)
      return () => clearTimeout(timer)
    }
    const step = Math.max(1, Math.ceil(total / (revealMs(total) / 30)))
    const timer = setTimeout(() => setTyped(Math.min(total, typed + step)), 30)
    return () => clearTimeout(timer)
  }, [typed, last])

  // Opening the conversation, or a new message in it while open, reads what the bot said.
  useEffect(() => {
    if (!history.data) return
    void (async () => {
      try {
        await post(`${base}/bots/${bot.handle}/read`)
        await onRead()
      } catch (e) {
        // The unread count is the owner's: a team member is refused, and that is expected.
        if (e instanceof ApiError && e.status === 403) return
        setError(e instanceof Error ? e.message : String(e))
      }
    })()
    // onRead changes on each render of the page; the read follows the conversation, not it.
  }, [base, bot.handle, messages.length, history.data !== undefined])

  // The log opens at the newest message and follows it as it grows: new messages, each letter of
  // an answer, markdown that finishes drawing. Once the owner scrolls up to read, it stays put.
  const stuck = useRef(true)
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = log.current
    const inner = content.current
    if (!el || !inner) return
    stuck.current = true
    const follow = () => {
      if (stuck.current) el.scrollTop = el.scrollHeight
    }
    const onScroll = () => {
      stuck.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48
    }
    follow()
    el.addEventListener('scroll', onScroll, { passive: true })
    const watch = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(follow)
    watch?.observe(inner)
    return () => {
      el.removeEventListener('scroll', onScroll)
      watch?.disconnect()
    }
  }, [tab, expanded])
  useEffect(() => {
    const el = log.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [messages.length, pending, greeting, typed, last])

  function send(event: FormEvent) {
    event.preventDefault()
    const message = text.trim()
    if (!message || busy) return
    // What the owner just sent is worth seeing, wherever the log was scrolled.
    stuck.current = true
    setText('')
    const addressed = addressedBot(message)
    if (
      addressed &&
      addressed.handle !== bot.handle &&
      team.some((b) => b.handle === addressed.handle)
    ) {
      onAddressed(addressed.handle, addressed.text)
      return
    }
    ask(message)
  }

  /** Sends an answer the bot offered, as if the owner had typed it. */
  function answer(choice: string) {
    if (busy) return
    stuck.current = true
    ask(choice)
  }

  const shown: BotMessageView[] =
    last && messages.length < last.before + (last.owner === undefined ? 1 : 2)
      ? [
          ...messages,
          ...(last.owner === undefined
            ? []
            : [
                {
                  id: 'last-owner',
                  role: 'owner' as const,
                  channel: 'app',
                  fromHandle: null,
                  text: last.owner,
                  createdAt: '',
                },
              ]),
          {
            id: 'last-bot',
            role: 'bot',
            channel: 'app',
            fromHandle: null,
            text: last.reply,
            createdAt: '',
          },
        ]
      : messages
  const writing = typed !== undefined && last !== undefined
  const visible = writing
    ? shown.map((m, i) =>
        i === shown.length - 1 && m.role === 'bot'
          ? { ...m, text: splitChoices(last.reply).body.slice(0, typed) }
          : m,
      )
    : shown
  const mood: BotFaceMood = !bot.enabled
    ? 'asleep'
    : busy || working
      ? 'thinking'
      : writing
        ? 'writing'
        : happy
          ? 'happy'
          : text.trim()
            ? 'listening'
            : 'idle'
  // Acted out in the header; the face beside the message is too small to draw it.
  const acting = mood === 'thinking' && doing ? DOING_FACE[doing] : undefined
  const teammate = (handle: string) => team.find((b) => b.handle === handle)
  // The answers the newest message offers, once it is written out and while nobody is waiting.
  const newest = visible.at(-1)
  const offered =
    newest?.role === 'bot' && !writing && !busy && bot.enabled
      ? splitChoices(newest.text).choices
      : []

  const chat = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={log}
        role="log"
        aria-label={c.conversation(bot.name)}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4"
      >
        <div ref={content} className="flex flex-col gap-4">
          {history.error ? <Quiet>{history.error}</Quiet> : null}
          {history.data && visible.length === 0 && !busy ? (
            <Quiet>{bot.enabled ? c.empty(bot.name) : c.asleep(bot.name)}</Quiet>
          ) : null}
          {visible.map((m) =>
            m.role === 'owner' ? (
              <div key={m.id} className="flex max-w-[80%] flex-col items-end gap-1 self-end">
                {m.channel === 'routine' ? <Badge variant="outline">{c.fromRoutine}</Badge> : null}
                {m.fromHandle ? (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {teammate(m.fromHandle) ? (
                      <BotFace look={botFace(teammate(m.fromHandle)!)} size={18} still />
                    ) : null}
                    {c.from(m.fromHandle)}
                  </span>
                ) : null}
                <div className="rounded-2xl bg-foreground px-3.5 py-2 whitespace-pre-wrap text-background">
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex max-w-[92%] items-start gap-2.5">
                <BotFace
                  look={botFace(bot)}
                  seed={bot.handle}
                  size={28}
                  still
                  className="mt-0.5 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  {m.analyzed ? (
                    <AnalyzedAnswer
                      base={base}
                      messageId={m.id}
                      fallback={splitChoices(m.text).body}
                    />
                  ) : (
                    <Markdown source={splitChoices(m.text).body} />
                  )}
                </div>
              </div>
            ),
          )}
          {offered.length > 0 ? (
            <div
              role="group"
              aria-label={c.answers(bot.name)}
              className="flex flex-col items-start gap-1.5 pl-[2.375rem]"
            >
              {offered.map((choice, i) => (
                <Button
                  key={choice}
                  type="button"
                  variant="secondary"
                  onClick={() => answer(choice)}
                  className="h-auto max-w-full items-start justify-start py-1.5 text-left whitespace-normal"
                >
                  <span
                    aria-hidden
                    className="font-mono text-xs leading-5 font-semibold text-primary"
                  >
                    {String.fromCharCode(65 + i)}
                  </span>
                  <span>{choice}</span>
                </Button>
              ))}
              <Button
                type="button"
                variant="ghost"
                onClick={() => composer.current?.focus()}
                className="text-muted-foreground"
              >
                {c.somethingElse}
              </Button>
            </div>
          ) : null}
          {greeting ? (
            <div className="flex items-center gap-2.5">
              <BotFace
                look={botFace(bot)}
                seed={bot.handle}
                size={28}
                mood="thinking"
                className="shrink-0"
              />
              <Quiet role="status">{busyWith(c, bot.name, doing)}</Quiet>
            </div>
          ) : null}
          {pending ? (
            <>
              {messages.length > pendingAt ? null : (
                <div className="max-w-[80%] self-end rounded-2xl bg-foreground px-3.5 py-2 whitespace-pre-wrap text-background">
                  {pending}
                </div>
              )}
              <div className="flex items-center gap-2.5">
                <BotFace
                  look={botFace(bot)}
                  seed={bot.handle}
                  size={28}
                  mood="thinking"
                  className="shrink-0"
                />
                <Quiet role="status">{busyWith(c, bot.name, doing)}</Quiet>
              </div>
            </>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-border p-3">
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {c.sendError}: {error}
          </p>
        ) : null}
        {dropped !== undefined ? (
          <p role="status" className="text-sm text-muted-foreground">
            {c.connectionDropped}
          </p>
        ) : null}
        <form onSubmit={send} className="flex items-end gap-2">
          <Textarea
            ref={composer}
            aria-label={c.message(bot.name)}
            placeholder={c.composer(bot.name)}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) send(e)
            }}
            rows={2}
            disabled={!bot.enabled}
            className="min-h-10 min-w-0 flex-1 resize-none"
          />
          <Button type="submit" size="icon" disabled={busy || !bot.enabled} aria-label={c.send}>
            <Send aria-hidden className="size-4" />
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">{c.nothingPublished}</p>
      </div>
    </div>
  )

  // The bot's Chrome is on: the conversation offers its screen side by side.
  const browserBar = screenOn(computer.resource.data) ? (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/50 px-4 py-2 text-sm">
      <MonitorPlay aria-hidden className="size-4 text-muted-foreground" />
      <span className="mr-auto">{c.computerOnBar(bot.name)}</span>
      <Button size="sm" variant="secondary" onClick={() => setExpanded(true)}>
        <Maximize2 aria-hidden className="size-4" />
        {c.computerExpand}
      </Button>
    </div>
  ) : null

  /**
   * After the owner gives the browser back, a bot that was waiting on them carries on: the message
   * shows in the conversation like any other, so the owner sees what the bot was told.
   */
  function continueAfterRelease() {
    if (busy || !bot.enabled || messages.at(-1)?.role !== 'bot') return
    stuck.current = true
    ask(c.computerContinue)
  }

  // The conversation and the bot's screen side by side, over the whole window.
  const sideBySide = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={c.computerSideBySide(bot.name)}
      className="fixed inset-0 z-[100] flex flex-col bg-background text-foreground"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        <BotFace
          look={botFace(bot)}
          seed={bot.handle}
          size={36}
          mood={mood}
          activity={acting}
          className="shrink-0"
        />
        <p className="mr-auto flex items-baseline gap-2">
          <span className="font-semibold">{bot.name}</span>
          <span className="font-mono text-xs text-muted-foreground">@{bot.handle}</span>
        </p>
        <Button
          size="icon"
          variant="ghost"
          aria-label={c.computerCollapse}
          title={c.computerCollapse}
          onClick={() => setExpanded(false)}
        >
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex h-[45dvh] shrink-0 p-3 lg:order-2 lg:h-auto lg:min-w-0 lg:flex-1">
          {computer.resource.signedOut ? (
            <Quiet>{c.computerOwnerOnly}</Quiet>
          ) : (
            <BotScreen
              computer={computer}
              bot={bot}
              whenOff={c.computerScreenOff(bot.name)}
              onReleased={continueAfterRelease}
            />
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col border-t border-border lg:order-1 lg:w-[26rem] lg:flex-none lg:border-t-0 lg:border-r">
          {chat}
        </div>
      </div>
    </div>
  )

  return (
    <>
      <Surface label={c.conversation(bot.name)} fill className="h-full">
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3">
          {onBack ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={onBack}
              aria-label={c.team}
              className="-ml-2"
            >
              <ChevronLeft aria-hidden className="size-4" />
            </Button>
          ) : null}
          <BotFace
            look={botFace(bot)}
            seed={bot.handle}
            size={onBack ? 44 : 60}
            mood={mood}
            activity={acting}
            followPointer
            className="shrink-0"
          />
          {/* On a phone the header keeps to one line, so the conversation gets the room. */}
          <div className={onBack ? 'min-w-0 flex-1' : 'min-w-[12rem] flex-1'}>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-lg font-semibold">{bot.name}</span>
              <span className="font-mono text-xs text-muted-foreground">@{bot.handle}</span>
            </p>
            <p className={`text-sm text-muted-foreground ${onBack ? 'truncate' : ''}`}>
              {bot.role}
            </p>
            {onBack ? null : <p className="text-xs text-muted-foreground">{bot.voice}</p>}
          </div>
          {bot.preset ? null : <DeleteBot base={base} bot={bot} onDeleted={onDeleted} />}
          <div role="tablist" aria-label={bot.name} className="flex gap-1 rounded-lg bg-muted p-1">
            {BOT_TABS.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`h-8 rounded-md px-3 text-sm ${tab === key ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'}`}
              >
                {c[key]}
              </button>
            ))}
          </div>
        </div>
        {tab === 'routines' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Routines base={base} bot={bot} />
          </div>
        ) : tab === 'profile' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <BotProfile key={bot.handle} base={base} bot={bot} onSaved={onSaved} />
          </div>
        ) : tab === 'computer' ? (
          // The screen takes the room left under the controls, so it never scrolls them away.
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <BotComputer
              base={base}
              bot={bot}
              computer={computer}
              onSaved={onSaved}
              onExpand={() => setExpanded(true)}
            />
          </div>
        ) : expanded ? null : (
          <>
            {browserBar}
            {chat}
          </>
        )}
      </Surface>
      {expanded ? createPortal(sideBySide, document.body) : null}
    </>
  )
}

/** Deletes a bot the owner created, after a second click that names what goes with it. */
function DeleteBot({
  base,
  bot,
  onDeleted,
}: {
  base: string
  bot: BotView
  onDeleted: () => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.bots
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string>()
  async function remove() {
    try {
      await del(`${base}/bots/${bot.handle}`)
      await onDeleted()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <span className="flex items-center gap-2">
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {c.deleteError}: {error}
        </span>
      ) : null}
      {confirming ? (
        <Button size="sm" variant="destructive" onClick={() => void remove()}>
          {c.confirmDelete(bot.name)}
        </Button>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
          {c.deleteBot}
        </Button>
      )}
    </span>
  )
}

/** One routine: what it asks, when, and its controls. */
function RoutineRow({
  routine,
  path,
  onChanged,
  onError,
}: {
  routine: BotRoutineView
  path: string
  onChanged: () => Promise<void>
  onError: (message: string) => void
}) {
  const { t, language } = useCopy()
  const c = t.bots
  const last = routine.runs[0]
  async function act(action: () => Promise<unknown>) {
    try {
      await action()
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    }
    await onChanged()
  }
  return (
    <li className="space-y-1.5 px-4 py-3 text-sm">
      <p className="whitespace-pre-wrap">{routine.instruction}</p>
      <p className="text-xs text-muted-foreground">
        <MetaLine
          items={[
            describeSchedule(routine.schedule, t, language),
            routine.timezone,
            !routine.enabled && c.paused,
          ]}
        />
      </p>
      {last ? (
        <p className="text-xs text-muted-foreground">
          <Badge variant="outline" className="mr-1">
            {t.automations.runState[last.state]}
          </Badge>
          {last.error ?? null}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void act(() => post(`${path}/${routine.id}/test`))}
        >
          {c.test}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void act(() => patch(`${path}/${routine.id}`, { enabled: !routine.enabled }))
          }
        >
          {routine.enabled ? c.pause : c.resume}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void act(() => del(`${path}/${routine.id}`))}
        >
          {c.remove}
        </Button>
      </div>
    </li>
  )
}

/** What one bot does by itself on a schedule, and the form to give it more. */
function Routines({ base, bot }: { base: string; bot: BotView }) {
  const { t } = useCopy()
  const c = t.bots
  const path = `${base}/bots/${bot.handle}/routines`
  const list = useResource<BotRoutinesView>(path)
  const [instruction, setInstruction] = useState('')
  const [preset, setPreset] = useState<Preset>({ kind: 'daily', time: '09:00' })
  const [timezone, setTimezone] = useState(browserTimeZone)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function add(event: FormEvent) {
    event.preventDefault()
    const schedule = cronOf(preset)
    if (!instruction.trim() || !schedule) return
    setBusy(true)
    setError(undefined)
    try {
      await post(path, { instruction: instruction.trim(), schedule, timezone: timezone.trim() })
      setInstruction('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      await list.reload()
    }
  }

  const routines = list.data?.routines ?? []
  const id = `routine-${bot.handle}`
  return (
    <Surface title={c.routines} icon={CalendarClock} lede={c.routinesLede(bot.name)}>
      {list.error ? <Quiet>{list.error}</Quiet> : null}
      {list.data && routines.length === 0 ? <Quiet>{c.noRoutines(bot.name)}</Quiet> : null}
      {routines.length > 0 ? (
        <ul aria-label={c.routines} className="divide-y divide-border">
          {routines.map((r) => (
            <RoutineRow
              key={r.id}
              routine={r}
              path={path}
              onChanged={list.reload}
              onError={setError}
            />
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="px-4 text-sm text-destructive">
          {c.routineError}: {error}
        </p>
      ) : null}
      <form onSubmit={add} className="space-y-3 border-t border-border bg-muted/30 px-4 py-3">
        {isAnalyst(bot) ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              // The numbers come from the metric catalog, so every figure links to its source.
              setInstruction(c.weeklyReportInstruction)
              setPreset({ ...WEEKLY_REPORT_SCHEDULE })
            }}
          >
            {c.weeklyReport}
          </Button>
        ) : null}
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">{c.instruction}</span>
          <Textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={2}
            maxLength={2000}
            aria-describedby={`${id}-hint`}
          />
        </label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {c.instructionHint}
        </p>
        <ScheduleFields
          id={id}
          preset={preset}
          onPreset={setPreset}
          timezone={timezone}
          onTimezone={setTimezone}
          kinds={ROUTINE_KINDS}
        />
        <Button type="submit" size="sm" disabled={busy || !bot.enabled}>
          {c.addRoutine}
        </Button>
      </form>
    </Surface>
  )
}

function ProjectBots({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const c = t.bots
  const base = `/api/projects/${projectId}`
  const team = useResource<BotsView>(`${base}/bots`)
  const phone = useWidth() === 'compact'
  // A link such as the one a bot sends when it needs the owner in its browser opens that bot and tab.
  const [params] = useSearchParams()
  const [open, setOpen] = useState<string | undefined>(() => params.get('bot') ?? undefined)
  const [linkedTab] = useState(() => ({
    handle: params.get('bot'),
    tab: tabOf(params.get('tab')),
    sideBySide: params.get('view') === 'side',
  }))
  const [adding, setAdding] = useState(false)
  const [editingRules, setEditingRules] = useState(false)
  // The bot just created, which greets the owner when its conversation opens.
  const [created, setCreated] = useState<string>()
  // The bots working on an answer now, so the team list shows them thinking.
  const [working, setWorking] = useState<Record<string, boolean>>({})
  const waiting = Object.values(working).some(Boolean)
  const doing = useResource<{ doing: TeamDoing }>(`${base}/doing`, {
    everyMs: DOING_MS,
    enabled: waiting,
  }).data?.doing
  const doingNow = (handle: string) => (working[handle] ? doing?.[handle] : undefined)
  // A message typed in one bot's box for another (`@quill ...`), sent when that bot opens.
  const [handed, setHanded] = useState<{ handle: string; text: string; id: number }>()

  if (!team.data) {
    return team.error ? (
      <Alert intent="destructive" title={c.loadError} description={team.error} />
    ) : (
      <Quiet role="status">{c.loading}</Quiet>
    )
  }
  const bots = team.data.bots
  // On a phone the list and the conversation take turns; elsewhere a conversation is always open.
  const current = bots.find((b) => b.handle === open) ?? (phone ? undefined : bots[0])
  const list = (
    <Surface label={c.team} fill className="h-full">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
        <h2 className="flex-1 font-semibold">{c.team}</h2>
        <Button
          size="icon"
          variant="ghost"
          aria-label={c.teamRules}
          title={c.teamRules}
          onClick={() => setEditingRules(true)}
          className="rounded-full"
        >
          <ScrollText aria-hidden className="size-4" />
        </Button>
        <Button asChild size="icon" variant="ghost" className="rounded-full">
          <Link
            to={`/setup#${telegramAnchor(projectId)}`}
            aria-label={c.addToTelegram}
            title={c.addToTelegram}
          >
            <Send aria-hidden className="size-4" />
          </Link>
        </Button>
        <Button
          size="icon"
          aria-label={c.newBot}
          title={c.newBot}
          onClick={() => setAdding(true)}
          className="rounded-full"
        >
          <Plus aria-hidden className="size-4" />
        </Button>
      </div>
      <ul
        aria-label={c.team}
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-2"
      >
        {bots.map((b) => (
          <TeamMember
            key={b.handle}
            bot={b}
            open={b.handle === current?.handle}
            working={!!working[b.handle]}
            doing={doingNow(b.handle)}
            onOpen={() => setOpen(b.handle)}
          />
        ))}
      </ul>
    </Surface>
  )
  const conversation = current ? (
    <Conversation
      key={`${current.handle}-${handed?.handle === current.handle ? handed.id : 0}`}
      base={base}
      bot={current}
      team={bots}
      working={!!working[current.handle]}
      doing={doingNow(current.handle)}
      onWorking={(handle, busy) => setWorking((w) => ({ ...w, [handle]: busy }))}
      firstMessage={handed?.handle === current.handle ? handed.text : undefined}
      welcome={created === current.handle}
      onAddressed={(handle, text) => {
        setHanded({ handle, text, id: Date.now() })
        setOpen(handle)
      }}
      onRead={team.reload}
      onDeleted={async () => {
        setOpen(undefined)
        await team.reload()
      }}
      onSaved={team.reload}
      startTab={linkedTab.handle === current.handle ? linkedTab.tab : undefined}
      startExpanded={linkedTab.handle === current.handle && linkedTab.sideBySide}
      onBack={phone ? () => setOpen(undefined) : undefined}
    />
  ) : null
  return (
    <>
      {phone ? (
        <div className="min-h-0 flex-1">{conversation ?? list}</div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[17rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-4 lg:grid-cols-[21rem_minmax(0,1fr)]">
          {list}
          <div className="min-h-0 min-w-0">{conversation}</div>
        </div>
      )}
      {adding ? (
        <NewBotDialog
          base={base}
          templates={team.data.templates ?? []}
          onClose={() => setAdding(false)}
          onCreated={async (handle) => {
            await team.reload()
            setAdding(false)
            setCreated(handle)
            setOpen(handle)
          }}
        />
      ) : null}
      {editingRules ? <TeamRulesDialog base={base} onClose={() => setEditingRules(false)} /> : null}
    </>
  )
}

/**
 * The page height that fits the window under the top bar, the page margins and, past a phone, the
 * status bar: the page itself never scrolls, the team list and each conversation do.
 */
const FIT = {
  compact: 'h-[calc(100dvh-6.75rem)]',
  medium: 'h-[calc(100dvh-8.5rem)]',
  expanded: 'h-[calc(100dvh-8.5rem)]',
} as const

/**
 * The marketing team and a conversation with each bot. One team works for every project and lives
 * in the team project, so the page shows it whatever project the other pages are on; a member who
 * cannot open the team project sees the team of the project they can open.
 */
export default function BotsPage() {
  const { t } = useCopy()
  const width = useWidth()
  const projects = useResource<ProjectView[]>('/api/projects', { everyMs: 60_000 })
  const home = projects.data?.find((p) => p.team)
  return (
    <div className={`flex min-h-[28rem] flex-col gap-4 ${FIT[width]}`}>
      <PageHeader title={t.bots.heading} lede={width === 'compact' ? undefined : t.bots.lede} />
      {home ? (
        <ProjectBots key={home.id} projectId={home.id} />
      ) : (
        <ProjectScope label={t.bots.team} empty={t.bots.noProject}>
          {({ project }) => <ProjectBots key={project.id} projectId={project.id} />}
        </ProjectScope>
      )}
    </div>
  )
}
