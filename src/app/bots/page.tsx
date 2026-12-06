import { Alert, Badge, Button } from '@getloopscale/ui'
import { Bot as BotIcon, CalendarClock, Send, Sparkles } from 'lucide-react'
import { Markdown } from 'loopzero-ui/markdown'
import { useState, type FormEvent } from 'react'

import type {
  BotMessageView,
  BotRoutineView,
  BotRoutinesView,
  BotsView,
  BotView,
} from '../../shared/panel'
import { ProjectScope } from '../components/ProjectScope'
import { ScheduleFields } from '../components/ScheduleFields'
import { PageHeader, Quiet, STACK, Surface } from '../components/ui/Surface'
import { del, patch, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'
import {
  browserTimeZone,
  cronOf,
  describeSchedule,
  type Preset,
  type PresetKind,
} from '../lib/schedule'

const ROUTINE_KINDS: readonly PresetKind[] = ['daily', 'weekdays', 'weekly', 'custom']

/** One bot in the team list: its name, handle and role, marked when its conversation is open. */
function TeamMember({ bot, open, onOpen }: { bot: BotView; open: boolean; onOpen: () => void }) {
  const { t } = useCopy()
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={open ? 'true' : undefined}
        className={`w-full rounded-md px-3 py-2 text-left ${open ? 'bg-muted' : 'hover:bg-muted/60'}`}
      >
        <span className="flex items-center gap-2">
          <span className="font-medium">{bot.name}</span>
          <span className="font-mono text-xs text-muted-foreground">@{bot.handle}</span>
          {bot.enabled ? null : <Badge variant="outline">{t.bots.off}</Badge>}
        </span>
        <span className="block text-sm text-muted-foreground">{bot.role}</span>
      </button>
    </li>
  )
}

/** The conversation with one bot, and the box to write to it. */
function Conversation({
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
  const path = `${base}/bots/${bot.handle}/messages`
  const history = useResource<{ messages: BotMessageView[] }>(path)
  const [text, setText] = useState('')
  const [pending, setPending] = useState<string>()
  // The last exchange, shown until the next read of the conversation carries it.
  const [last, setLast] = useState<{ owner: string; reply: string; before: number }>()
  const [error, setError] = useState<string>()
  const messages = history.data?.messages ?? []

  function send(event: FormEvent) {
    event.preventDefault()
    const message = text.trim()
    if (!message || pending) return
    const before = messages.length
    setPending(message)
    setText('')
    setError(undefined)
    void (async () => {
      try {
        const { reply } = await post<{ reply: string }>(path, { message })
        setLast({ owner: message, reply, before })
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setPending(undefined)
        await history.reload()
      }
    })()
  }

  const shown: BotMessageView[] =
    last && messages.length < last.before + 2
      ? [
          ...messages,
          {
            id: 'last-owner',
            role: 'owner',
            channel: 'app',
            fromHandle: null,
            text: last.owner,
            createdAt: '',
          },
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
  return (
    <Surface
      title={bot.name}
      icon={BotIcon}
      lede={bot.voice}
      action={bot.preset ? undefined : <DeleteBot base={base} bot={bot} onDeleted={onDeleted} />}
      padded
    >
      <div role="log" aria-label={c.conversation(bot.name)} className="flex flex-col gap-3">
        {history.error ? <Quiet>{history.error}</Quiet> : null}
        {history.data && shown.length === 0 && !pending ? <Quiet>{c.empty(bot.name)}</Quiet> : null}
        {shown.map((m) => (
          <div
            key={m.id}
            className={
              m.role === 'owner'
                ? 'self-end max-w-[80%] rounded-lg bg-muted px-3 py-2 whitespace-pre-wrap'
                : 'max-w-[90%]'
            }
          >
            {m.role === 'owner' && m.channel === 'routine' ? (
              <Badge variant="outline" className="mb-1">
                {c.fromRoutine}
              </Badge>
            ) : null}
            {m.role === 'owner' && m.fromHandle ? (
              <Badge variant="outline" className="mb-1">
                {c.from(m.fromHandle)}
              </Badge>
            ) : null}
            {m.role === 'owner' ? m.text : <Markdown source={m.text} />}
          </div>
        ))}
        {pending ? (
          <>
            <div className="self-end max-w-[80%] rounded-lg bg-muted px-3 py-2 whitespace-pre-wrap">
              {pending}
            </div>
            <Quiet role="status">{c.thinking(bot.name)}</Quiet>
          </>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {c.sendError}: {error}
        </p>
      ) : null}
      <form onSubmit={send} className="flex items-end gap-2">
        <textarea
          aria-label={c.message(bot.name)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) send(e)
          }}
          rows={2}
          disabled={!bot.enabled}
          className="min-h-10 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm"
        />
        <Button type="submit" size="sm" disabled={!!pending || !bot.enabled} aria-label={c.send}>
          <Send aria-hidden className="size-4" />
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">{c.nothingPublished}</p>
    </Surface>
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

/** The owner describes a bot; a model designs it and it joins the team. */
function NewBot({
  base,
  onCreated,
}: {
  base: string
  onCreated: (handle: string) => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.bots
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  async function create(event: FormEvent) {
    event.preventDefault()
    if (description.trim().length < 10) return
    setBusy(true)
    setError(undefined)
    try {
      const bot = await post<BotView>(`${base}/bots`, { description: description.trim() })
      setDescription('')
      await onCreated(bot.handle)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={create} className="space-y-2 border-t border-border p-3">
      <label className="block space-y-1 text-sm">
        <span className="flex items-center gap-1.5 font-medium">
          <Sparkles aria-hidden className="size-3.5" />
          {c.newBot}
        </span>
        <textarea
          aria-label={c.describeBot}
          aria-describedby="new-bot-hint"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          maxLength={2000}
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
        />
      </label>
      <p id="new-bot-hint" className="text-xs text-muted-foreground">
        {c.describeHint}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {c.createError}: {error}
        </p>
      ) : null}
      {busy ? <Quiet role="status">{c.creating}</Quiet> : null}
      <Button type="submit" size="sm" disabled={busy}>
        {c.createBot}
      </Button>
    </form>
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
        {describeSchedule(routine.schedule, t, language)} · {routine.timezone}
        {routine.enabled ? null : ` · ${c.paused}`}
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
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">{c.instruction}</span>
          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={2}
            maxLength={2000}
            aria-describedby={`${id}-hint`}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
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
  const base = `/api/projects/${projectId}`
  const team = useResource<BotsView>(`${base}/bots`)
  const [open, setOpen] = useState<string>()

  if (!team.data) {
    return team.error ? (
      <Alert intent="destructive" title={t.bots.loadError} description={team.error} />
    ) : (
      <Quiet role="status">{t.bots.loading}</Quiet>
    )
  }
  const bots = team.data.bots
  const current = bots.find((b) => b.handle === open) ?? bots[0]
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <Surface label={t.bots.team}>
        <ul aria-label={t.bots.team} className="flex flex-col gap-1 p-2">
          {bots.map((b) => (
            <TeamMember
              key={b.handle}
              bot={b}
              open={b.handle === current?.handle}
              onOpen={() => setOpen(b.handle)}
            />
          ))}
        </ul>
        <NewBot
          base={base}
          onCreated={async (handle) => {
            await team.reload()
            setOpen(handle)
          }}
        />
      </Surface>
      {current ? (
        <div className="flex min-w-0 flex-col gap-4">
          <Conversation
            key={current.handle}
            base={base}
            bot={current}
            onDeleted={async () => {
              setOpen(undefined)
              await team.reload()
            }}
          />
          <Routines key={`routines-${current.handle}`} base={base} bot={current} />
        </div>
      ) : null}
    </div>
  )
}

/** The project's team of bots, and a conversation with each one. */
export default function BotsPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.bots.heading} lede={t.bots.lede} />
      <ProjectScope label={t.bots.team} empty={t.bots.noProject}>
        {({ project }) => <ProjectBots key={project.id} projectId={project.id} />}
      </ProjectScope>
    </div>
  )
}
