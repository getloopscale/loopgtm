import { Button } from '@getloopscale/ui'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { Quiet } from '../components/ui/Surface'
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
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState<TeamRules>()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => panel.current?.focus(), [])
  useEffect(() => {
    let live = true
    get<TeamRules>(`${base}/team-rules`).then(
      (data) => {
        if (!live) return
        setLoaded(data)
        setText(data.rules)
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      live = false
    }
  }, [base])

  async function send(rules: string | null) {
    setBusy(true)
    setError(undefined)
    try {
      const data = await put<TeamRules>(`${base}/team-rules`, { rules })
      setLoaded(data)
      setText(data.rules)
      setBusy(false)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
      return false
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy || !loaded) return
    if (await send(text)) onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4">
      <button
        type="button"
        aria-label={c.close}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.stopPropagation()
            onClose()
          }
        }}
        className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none"
      >
        <header className="flex items-start gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-semibold">
              {c.teamRules}
            </h2>
            <p className="text-sm text-muted-foreground">{c.teamRulesLede}</p>
          </div>
          <Button size="sm" variant="ghost" aria-label={c.close} onClick={onClose}>
            <X aria-hidden className="size-4" />
          </Button>
        </header>
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
            <AutopilotSwitch base={base} />
            {loaded ? (
              <>
                <textarea
                  aria-label={c.teamRules}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={10}
                  maxLength={RULES_MAX}
                  className="min-h-48 rounded-md border border-border bg-background px-3 py-2 text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  {loaded.custom ? c.teamRulesCustom : c.teamRulesDefault}
                </p>
              </>
            ) : error ? null : (
              <Quiet role="status">{c.loading}</Quiet>
            )}
          </div>
          <footer className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
            <div className="min-w-0 flex-1">
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
            {loaded?.custom ? (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void send(null)}>
                {c.teamRulesReset}
              </Button>
            ) : null}
            <Button type="submit" disabled={busy || !loaded}>
              {c.save}
            </Button>
          </footer>
        </form>
      </div>
    </div>
  )
}
