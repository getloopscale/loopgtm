import { Alert, Button } from '@getloopscale/ui'
import { Maximize2 } from 'lucide-react'
import { useState } from 'react'

import type { BotView, ComputerView } from '../../shared/panel'
import { Quiet } from '../components/ui/Surface'
import { patch, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource, type Resource } from '../lib/live'
import { BrowserProfileField } from './BrowserProfileField'

type Action = 'watch' | 'take' | 'release' | 'stop'

export type Computer = {
  resource: Resource<ComputerView>
  busy: boolean
  error: string | undefined
  act: (action: Action) => Promise<boolean>
}

/**
 * A bot's computer as the page holds it: one read for the conversation, faster while its screen is
 * in view, and the owner's actions on it.
 */
export function useComputer(base: string, handle: string, watching: boolean): Computer {
  const path = `${base}/bots/${handle}/computer`
  const resource = useResource<ComputerView>(path, { everyMs: watching ? 5_000 : 15_000 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function act(action: Action): Promise<boolean> {
    setBusy(true)
    setError(undefined)
    try {
      await post(path, { action })
      await resource.reload()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  return { resource, busy, error, act }
}

/** Whether the bot's own Chrome is on, with a screen to show. */
export function screenOn(view: ComputerView | undefined): boolean {
  return view?.state === 'watching' || view?.state === 'owner'
}

/** The line that says who holds the browser, and the buttons that change it. */
export function ComputerControls({
  computer,
  bot,
  onReleased,
  children,
}: {
  computer: Computer
  bot: BotView
  /** Called after the owner gave the browser back. */
  onReleased?: () => void
  /** More buttons, after these. */
  children?: React.ReactNode
}) {
  const { t } = useCopy()
  const c = t.bots
  const view = computer.resource.data
  if (!view || view.state === 'unavailable') return null
  const { busy, act } = computer
  const status =
    view.state === 'off'
      ? c.computerOff(bot.name)
      : view.state === 'watching'
        ? c.computerWatching(bot.name)
        : view.state === 'owner'
          ? c.computerOwner(bot.name)
          : c.computerBusy(view.botName ?? (view.botHandle ? `@${view.botHandle}` : '?'))
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="mr-auto text-sm">
          {status}
        </p>
        {view.state === 'off' ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act('watch')}>
            {c.computerWatch}
          </Button>
        ) : null}
        {view.state === 'off' || view.state === 'watching' ? (
          <Button size="sm" disabled={busy} onClick={() => void act('take')}>
            {c.computerTake}
          </Button>
        ) : null}
        {view.state === 'owner' ? (
          <Button
            size="sm"
            disabled={busy}
            onClick={async () => {
              if ((await act('release')) && onReleased) onReleased()
            }}
          >
            {c.computerRelease(bot.name)}
          </Button>
        ) : null}
        {screenOn(view) ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act('stop')}>
            {c.computerStop}
          </Button>
        ) : null}
        {children}
      </div>
      {computer.error ? (
        <p role="alert" className="text-sm text-destructive">
          {c.computerError}: {computer.error}
        </p>
      ) : null}
    </div>
  )
}

/** The live screen of the bot's Chrome, framed by who holds it. */
export function ComputerScreen({
  view,
  bot,
  className = '',
}: {
  view: ComputerView | undefined
  bot: BotView
  className?: string
}) {
  const { t } = useCopy()
  const c = t.bots
  if (view?.state !== 'watching' && view?.state !== 'owner') {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground ${className}`}
      >
        {view?.state === 'busy'
          ? c.computerBusy(view.botName ?? (view.botHandle ? `@${view.botHandle}` : '?'))
          : c.computerScreenOff(bot.name)}
      </div>
    )
  }
  return (
    // A new address per mode: the screen reconnects view only or with input.
    <iframe
      key={view.viewerUrl}
      src={view.viewerUrl}
      title={c.computerScreen(bot.name)}
      className={`w-full rounded-lg border bg-black ${view.state === 'owner' ? 'border-primary ring-2 ring-primary' : 'border-border'} ${className}`}
    />
  )
}

/**
 * The Computer tab: the bot's own browser. The owner turns it on to watch the bot work, takes
 * keyboard and mouse to sign in or get past what the bot cannot, and gives it back, here or side
 * by side with the conversation.
 */
export function BotComputer({
  base,
  bot,
  computer,
  onSaved,
  onExpand,
}: {
  base: string
  bot: BotView
  computer: Computer
  onSaved: () => Promise<void>
  onExpand: () => void
}) {
  const { t } = useCopy()
  const c = t.bots
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const allowed = bot.tools.includes('browser')

  async function allow(on: boolean) {
    setSaving(true)
    setError(undefined)
    try {
      const tools = on ? [...bot.tools, 'browser'] : bot.tools.filter((name) => name !== 'browser')
      await patch(`${base}/bots/${bot.handle}`, { tools })
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const { resource } = computer
  if (resource.signedOut) return <Quiet>{c.computerOwnerOnly}</Quiet>
  const view = resource.data
  if (!view) {
    return resource.error ? (
      <div className="p-4">
        <Alert intent="destructive" title={c.computerError} description={resource.error} />
      </div>
    ) : (
      <Quiet role="status">{c.computerLoading}</Quiet>
    )
  }
  if (view.state === 'unavailable') return <Quiet>{c.computerUnavailable}</Quiet>

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
      <p className="text-sm text-muted-foreground">{c.computerLede(bot.name)}</p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={allowed}
          disabled={saving}
          onChange={(e) => void allow(e.target.checked)}
          className="mt-0.5"
        />
        <span>
          <span className="font-medium">{c.computerAllow(bot.name)}</span>
          <span className="block text-xs text-muted-foreground">{c.computerAllowHint}</span>
        </span>
      </label>
      {allowed ? (
        <BrowserProfileField
          key={bot.browserProfile ?? ''}
          base={base}
          handle={bot.handle}
          value={bot.browserProfile}
          onSaved={onSaved}
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {c.computerError}: {error}
        </p>
      ) : null}
      <ComputerControls computer={computer} bot={bot}>
        <Button size="sm" variant="ghost" onClick={onExpand}>
          <Maximize2 aria-hidden className="size-4" />
          {c.computerExpand}
        </Button>
      </ComputerControls>
      {screenOn(view) ? <ComputerScreen view={view} bot={bot} className="min-h-64 flex-1" /> : null}
    </div>
  )
}
