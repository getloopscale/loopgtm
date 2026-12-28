import { Alert, Button, Checkbox } from '@getloopscale/ui'
import { BotComputerPanel, type BotComputerState } from 'loopzero-ui/bot-computer-panel'
import { Maximize2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'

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

const STATE = {
  off: 'off',
  watching: 'watching',
  owner: 'person',
  busy: 'busy',
  unavailable: 'unavailable',
} as const satisfies Record<ComputerView['state'], BotComputerState>

/** The live screen of the bot's Chrome, who holds it, and the buttons that change that. */
export function BotScreen({
  computer,
  bot,
  whenOff,
  onReleased,
  actions,
}: {
  computer: Computer
  bot: BotView
  /** What the panel says while the browser is off. */
  whenOff: string
  /** Called after the owner gave the browser back. */
  onReleased?: () => void
  /** More buttons, after the ones of the panel. */
  actions?: ReactNode
}) {
  const { t } = useCopy()
  const c = t.bots
  const view = computer.resource.data
  if (!view) return null
  const { act } = computer
  const holder =
    view.state === 'busy'
      ? (view.botName ?? (view.botHandle ? `@${view.botHandle}` : '?'))
      : undefined
  const viewerUrl = view.state === 'watching' || view.state === 'owner' ? view.viewerUrl : undefined
  return (
    <BotComputerPanel
      size="fill"
      className="flex-1"
      botName={bot.name}
      state={STATE[view.state]}
      holder={holder}
      pending={computer.busy}
      error={computer.error && `${c.computerError}: ${computer.error}`}
      onWatch={async () => void (await act('watch'))}
      onTakeOver={async () => void (await act('take'))}
      onGiveBack={async () => {
        if (await act('release')) onReleased?.()
      }}
      onStop={async () => void (await act('stop'))}
      actions={
        <>
          {view.state === 'off' ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={computer.busy}
              onClick={() => void act('take')}
            >
              {c.computerTake}
            </Button>
          ) : null}
          {actions}
        </>
      }
      labels={{
        states: {
          off: () => whenOff,
          starting: () => c.computerLoading,
          watching: c.computerWatching,
          person: c.computerOwner,
          busy: (_name, other) => c.computerBusy(other ?? '?'),
          unavailable: () => c.computerUnavailable,
        },
        watch: c.computerWatch,
        takeOver: c.computerTake,
        giveBack: c.computerRelease(bot.name),
        stop: c.computerStop,
      }}
    >
      {/* A new address per mode: the screen reconnects view only or with input. */}
      <iframe
        key={viewerUrl}
        src={viewerUrl}
        title={c.computerScreen(bot.name)}
        className="size-full"
      />
    </BotComputerPanel>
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
  const allowId = useId()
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
      <div className="flex items-start gap-2 text-sm">
        <Checkbox
          id={allowId}
          checked={allowed}
          disabled={saving}
          onCheckedChange={(on) => void allow(on === true)}
          aria-describedby={`${allowId}-hint`}
          className="mt-0.5"
        />
        <div>
          <label htmlFor={allowId} className="font-medium">
            {c.computerAllow(bot.name)}
          </label>
          <p id={`${allowId}-hint`} className="text-xs text-muted-foreground">
            {c.computerAllowHint}
          </p>
        </div>
      </div>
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
      <BotScreen
        computer={computer}
        bot={bot}
        whenOff={c.computerOff(bot.name)}
        actions={
          <Button size="sm" variant="ghost" onClick={onExpand}>
            <Maximize2 aria-hidden className="size-4" />
            {c.computerExpand}
          </Button>
        }
      />
    </div>
  )
}
