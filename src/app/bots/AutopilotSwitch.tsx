import { useEffect, useId, useState } from 'react'

import { get, put } from '../lib/api'
import { useCopy } from '../lib/copy'

/**
 * Turns the project's autopilot on or off. On, the team works alone: blog articles go online
 * without approval, and every social post waits for the owner's tap in Slack.
 */
export function AutopilotSwitch({ base }: { base: string }) {
  const { t } = useCopy()
  const c = t.bots
  const hintId = useId()
  const [on, setOn] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    let live = true
    get<{ autopilot: boolean }>(`${base}/autopilot`).then(
      (data) => live && setOn(data.autopilot),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      live = false
    }
  }, [base])

  async function change(next: boolean) {
    setBusy(true)
    setError(undefined)
    try {
      const data = await put<{ autopilot: boolean }>(`${base}/autopilot`, { autopilot: next })
      setOn(data.autopilot)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-1 rounded-md border border-border px-3 py-2">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={on ?? false}
          disabled={on === undefined || busy}
          aria-describedby={hintId}
          onChange={(e) => void change(e.target.checked)}
        />
        {c.autopilot}
      </label>
      <p id={hintId} className="text-xs text-muted-foreground">
        {c.autopilotHint}
      </p>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
