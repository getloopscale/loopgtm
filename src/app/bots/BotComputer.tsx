import { Alert, Button } from '@getloopscale/ui'
import { useState } from 'react'

import type { BotView, ComputerView } from '../../shared/panel'
import { Quiet } from '../components/ui/Surface'
import { patch, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

type Action = 'watch' | 'take' | 'release' | 'stop'

/**
 * A bot's own browser: the owner turns it on to watch the bot work, takes keyboard and mouse to
 * sign in or get past what the bot cannot, and gives it back. The screen is noVNC, served behind
 * the owner's sign in.
 */
export function BotComputer({
  base,
  bot,
  onSaved,
}: {
  base: string
  bot: BotView
  onSaved: () => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.bots
  const path = `${base}/bots/${bot.handle}/computer`
  const computer = useResource<ComputerView>(path, { everyMs: 5_000 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const allowed = bot.tools.includes('browser')

  async function act(action: Action) {
    setBusy(true)
    setError(undefined)
    try {
      await post(path, { action })
      await computer.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function allow(on: boolean) {
    setBusy(true)
    setError(undefined)
    try {
      const tools = on ? [...bot.tools, 'browser'] : bot.tools.filter((name) => name !== 'browser')
      await patch(`${base}/bots/${bot.handle}`, { tools })
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (computer.signedOut) return <Quiet>{c.computerOwnerOnly}</Quiet>
  const view = computer.data
  if (!view) {
    return computer.error ? (
      <div className="p-4">
        <Alert intent="destructive" title={c.computerError} description={computer.error} />
      </div>
    ) : (
      <Quiet role="status">{c.computerLoading}</Quiet>
    )
  }
  if (view.state === 'unavailable') return <Quiet>{c.computerUnavailable}</Quiet>

  const status =
    view.state === 'off'
      ? c.computerOff(bot.name)
      : view.state === 'watching'
        ? c.computerWatching(bot.name)
        : view.state === 'owner'
          ? c.computerOwner(bot.name)
          : c.computerBusy(view.botName ?? (view.botHandle ? `@${view.botHandle}` : '?'))

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
      <p className="text-sm text-muted-foreground">{c.computerLede(bot.name)}</p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={allowed}
          disabled={busy}
          onChange={(e) => void allow(e.target.checked)}
          className="mt-0.5"
        />
        <span>
          <span className="font-medium">{c.computerAllow(bot.name)}</span>
          <span className="block text-xs text-muted-foreground">{c.computerAllowHint}</span>
        </span>
      </label>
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
          <Button size="sm" disabled={busy} onClick={() => void act('release')}>
            {c.computerRelease(bot.name)}
          </Button>
        ) : null}
        {view.state === 'watching' || view.state === 'owner' ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act('stop')}>
            {c.computerStop}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {c.computerError}: {error}
        </p>
      ) : null}
      {view.state === 'watching' || view.state === 'owner' ? (
        // A new address per mode: the screen reconnects view only or with input.
        <iframe
          key={view.viewerUrl}
          src={view.viewerUrl}
          title={c.computerScreen(bot.name)}
          className={`min-h-64 w-full flex-1 rounded-lg border bg-black ${view.state === 'owner' ? 'border-primary ring-2 ring-primary' : 'border-border'}`}
        />
      ) : null}
    </div>
  )
}
