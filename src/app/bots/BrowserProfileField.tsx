import { Button } from '@getloopscale/ui'
import { useId, useState, type FormEvent } from 'react'

import { patch } from '../lib/api'
import { useCopy } from '../lib/copy'

/**
 * The shared browser profile a bot signs in with, named after the account (`x-yourbrand`). Bots
 * that name the same profile share one sign-in; an empty box goes back to the bot's own profile.
 */
export function BrowserProfileField({
  base,
  handle,
  value,
  onSaved,
}: {
  base: string
  handle: string
  value: string | null
  onSaved: () => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.bots
  const inputId = useId()
  const hintId = useId()
  const [text, setText] = useState(value ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(undefined)
    try {
      const profile = text.trim()
      await patch(`${base}/bots/${handle}`, { browserProfile: profile === '' ? null : profile })
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-1 text-sm">
      <label htmlFor={inputId} className="font-medium">
        {c.browserProfile}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="x-yourbrand"
          aria-describedby={hintId}
          maxLength={40}
          className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1"
        />
        <Button type="submit" size="sm" variant="secondary" disabled={saving}>
          {c.browserProfileSave}
        </Button>
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">
        {c.browserProfileHint}
      </p>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}
