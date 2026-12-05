import { Alert, Badge, Button } from '@getloopscale/ui'
import { Bot as BotIcon, Send } from 'lucide-react'
import { Markdown } from 'loopzero-ui/markdown'
import { useState, type FormEvent } from 'react'

import type { BotMessageView, BotsView, BotView } from '../../shared/panel'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, STACK, Surface } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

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
function Conversation({ base, bot }: { base: string; bot: BotView }) {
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
          { id: 'last-owner', role: 'owner', channel: 'app', text: last.owner, createdAt: '' },
          { id: 'last-bot', role: 'bot', channel: 'app', text: last.reply, createdAt: '' },
        ]
      : messages
  return (
    <Surface title={bot.name} icon={BotIcon} lede={bot.voice} padded>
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
      </Surface>
      {current ? <Conversation key={current.handle} base={base} bot={current} /> : null}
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
