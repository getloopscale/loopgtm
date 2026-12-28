import { AutopilotSwitch as KitSwitch } from 'loopzero-ui/autopilot-switch'
import { useEffect, useState } from 'react'

import { get, put } from '../lib/api'
import { useCopy } from '../lib/copy'

/**
 * Turns the project's autopilot on or off. On, the team works alone: blog articles go online
 * without approval, and every social post waits for the owner's tap in Slack.
 */
export function AutopilotSwitch({ base }: { base: string }) {
  const { t } = useCopy()
  const [on, setOn] = useState<boolean>()
  const [loadError, setLoadError] = useState<string>()

  useEffect(() => {
    let live = true
    get<{ autopilot: boolean }>(`${base}/autopilot`).then(
      (data) => live && setOn(data.autopilot),
      (e: unknown) => live && setLoadError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      live = false
    }
  }, [base])

  return (
    <KitSwitch
      checked={on ?? false}
      disabled={on === undefined}
      onCheckedChange={async (next) => {
        const data = await put<{ autopilot: boolean }>(`${base}/autopilot`, { autopilot: next })
        setOn(data.autopilot)
      }}
      label={t.bots.autopilot}
      description={t.bots.autopilotHint}
      error={loadError}
    />
  )
}
