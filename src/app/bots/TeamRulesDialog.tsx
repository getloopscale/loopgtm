import { Alert, Dialog } from '@getloopscale/ui'
import { TeamRulesDialog as KitDialog } from 'loopzero-ui/team-rules-dialog'
import { useEffect, useState } from 'react'

import { get, put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { AutopilotSwitch } from './AutopilotSwitch'

/** What the server answers about the team rules: the text in use and whether the owner wrote it. */
type TeamRules = { rules: string; custom: boolean; defaultRules: string }

const RULES_MAX = 4000

/**
 * The window where the owner writes how the project's bots work. Every bot reads these rules before
 * each turn; they start as LoopGTM's default and the owner can always go back to it.
 */
export function TeamRulesDialog({ base, onClose }: { base: string; onClose: () => void }) {
  const { t } = useCopy()
  const c = t.bots
  const [loaded, setLoaded] = useState<TeamRules>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    let live = true
    get<TeamRules>(`${base}/team-rules`).then(
      (data) => live && setLoaded(data),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      live = false
    }
  }, [base])

  const onOpenChange = (open: boolean) => {
    if (!open) onClose()
  }

  if (error) {
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <Dialog.Content>
          <Dialog.Header>
            <Dialog.Title>{c.teamRules}</Dialog.Title>
          </Dialog.Header>
          <Alert intent="destructive" title={c.teamRulesLoadError} description={error} />
        </Dialog.Content>
      </Dialog>
    )
  }
  if (!loaded) return null
  return (
    <KitDialog
      open
      onOpenChange={onOpenChange}
      rules={loaded.rules}
      originalRules={loaded.defaultRules}
      maxLength={RULES_MAX}
      onSave={async (rules) => {
        // No text of the owner is stored for the default rules, so a better default reaches them.
        await put(`${base}/team-rules`, { rules: rules === loaded.defaultRules ? null : rules })
      }}
      labels={{
        title: c.teamRules,
        description: `${c.teamRulesLede} ${loaded.custom ? c.teamRulesCustom : c.teamRulesDefault}`,
        reset: c.teamRulesReset,
        save: c.save,
      }}
    >
      <AutopilotSwitch base={base} />
    </KitDialog>
  )
}
