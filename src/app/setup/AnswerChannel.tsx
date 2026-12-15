import { Button, Input } from '@getloopscale/ui'
import { useState } from 'react'

import { useCopy } from '../lib/copy'
import type { Copy } from '../lib/copy/en'

type Props = {
  /** The chosen channel, or null for none. */
  value: string | null
  /** The workspace or server, for the controls' names. */
  place: string
  /** What a channel ID looks like on this platform. */
  pattern: RegExp
  /** Where the owner finds the channel ID on this platform. */
  hint: string
  save: (channelId: string | null) => Promise<void>
  /** What the channel is for, in words; by default, the one the team answers in. */
  words?: Copy['answerChannel']
}

/**
 * The channel a workspace or server answers in, and the controls that lock it to one channel or
 * open it again. An ID that does not look like one is refused here, before any request.
 */
export function AnswerChannel({ value, place, pattern, hint, save, words }: Props) {
  const { t } = useCopy()
  const c = words ?? t.answerChannel
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const submit = async (next: string | null) => {
    if (next !== null && !pattern.test(next)) {
      setError(c.invalid)
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      await save(next)
      setEditing(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const failure = error ? (
    <p role="alert" className="w-full text-sm text-destructive">
      {error}
    </p>
  ) : null

  if (editing) {
    return (
      <form
        aria-label={c.form(place)}
        onSubmit={(e) => {
          e.preventDefault()
          void submit(draft.trim())
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <Input
          aria-label={c.label}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="w-52 font-mono"
        />
        <Button size="sm" type="submit" disabled={busy}>
          {c.save}
        </Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
          {c.cancel}
        </Button>
        <p className="w-full text-xs text-muted-foreground">{hint}</p>
        {failure}
      </form>
    )
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className={value === null ? '' : 'font-mono'}>
        {value === null ? c.anywhere : c.only(value)}
      </span>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        aria-label={value === null ? c.lockPlace(place) : c.changePlace(place)}
        onClick={() => {
          setDraft(value ?? '')
          setError(undefined)
          setEditing(true)
        }}
      >
        {value === null ? c.lock : c.change}
      </Button>
      {value !== null ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          aria-label={c.unlockPlace(place)}
          onClick={() => void submit(null)}
        >
          {c.unlock}
        </Button>
      ) : null}
      {failure}
    </span>
  )
}
