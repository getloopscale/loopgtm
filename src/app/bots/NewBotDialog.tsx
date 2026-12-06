import { Button } from '@getloopscale/ui'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import type { BotLook } from '../../shared/bot-look'
import type { BotTemplateView, BotView } from '../../shared/panel'
import { Quiet } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { LookPicker } from './LookPicker'
import { Mascot } from './Mascot'

/** The face a bot of the owner starts with, before the owner picks another. */
const FIRST_LOOK: BotLook = { shape: 'quill', color: 'violet' }
const MIN_DESCRIPTION = 10

/**
 * The window that adds a bot to the team. The owner starts from a suggested teammate, whose job is
 * written already, or names a bot and says what it should do; either way the owner picks its name
 * and face and watches the face change while picking.
 */
export function NewBotDialog({
  base,
  templates,
  onClose,
  onCreated,
}: {
  base: string
  templates: readonly BotTemplateView[]
  onClose: () => void
  onCreated: (handle: string) => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.bots
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<string>()
  const [name, setName] = useState('')
  const [look, setLook] = useState<BotLook>(FIRST_LOOK)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const template = templates.find((tpl) => tpl.id === picked)
  const ready =
    name.trim() !== '' &&
    (template !== undefined || description.trim().length >= MIN_DESCRIPTION) &&
    !busy

  useEffect(() => panel.current?.focus(), [])

  function pick(next: BotTemplateView) {
    if (picked === next.id) {
      setPicked(undefined)
      return
    }
    setPicked(next.id)
    setName(next.name)
    setLook(next.look)
  }

  async function create(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(undefined)
    try {
      const body = template
        ? { template: template.id, name: name.trim(), look }
        : { description: description.trim(), name: name.trim(), look }
      const bot = await post<BotView>(`${base}/bots`, body)
      await onCreated(bot.handle)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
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
        className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl outline-none"
      >
        <header className="flex items-start gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-semibold">
              {c.newBot}
            </h2>
            <p className="text-sm text-muted-foreground">{c.newBotLede}</p>
          </div>
          <Button size="sm" variant="ghost" aria-label={c.close} onClick={onClose}>
            <X aria-hidden className="size-4" />
          </Button>
        </header>
        <form onSubmit={create} className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-5 sm:grid-cols-[15rem_minmax(0,1fr)]">
            <div className="flex flex-col items-center gap-4">
              <div className="flex size-36 items-center justify-center rounded-full bg-muted/60">
                <Mascot
                  bot={{ handle: name || 'new', stage: 'custom', preset: false, look }}
                  size={112}
                  mood={busy ? 'thinking' : 'idle'}
                  morph
                  followPointer
                />
              </div>
              <label className="flex w-full flex-col gap-1">
                <span className="text-xs text-muted-foreground">{c.name}</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={c.namePlaceholder}
                  maxLength={40}
                  className="h-9 rounded-md border border-border bg-background px-3 text-center text-sm"
                />
              </label>
              <div className="w-full">
                <LookPicker look={look} onChange={setLook} name="new-bot" />
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              {templates.length > 0 ? (
                <section className="flex flex-col gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">{c.suggested}</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {templates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        aria-pressed={picked === tpl.id}
                        onClick={() => pick(tpl)}
                        className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left ${picked === tpl.id ? 'border-foreground/60 bg-muted' : 'border-border hover:bg-muted/60'}`}
                      >
                        <Mascot
                          bot={{ handle: tpl.id, stage: 'custom', preset: false, look: tpl.look }}
                          size={36}
                          still
                          className="shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{tpl.name}</span>
                          <span className="block text-xs text-muted-foreground">{tpl.role}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
              {template ? (
                <section className="flex flex-col gap-1">
                  <h3 className="text-xs font-medium text-muted-foreground">{c.itsJob}</h3>
                  <p className="text-sm">{template.role}</p>
                </section>
              ) : (
                <div className="flex flex-col gap-1">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {c.whatItDoes}
                    </span>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows={4}
                      maxLength={2000}
                      aria-describedby={`${titleId}-hint`}
                      className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                    />
                  </label>
                  <p id={`${titleId}-hint`} className="text-xs text-muted-foreground">
                    {c.describeHint}
                  </p>
                </div>
              )}
            </div>
          </div>
          <footer className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
            <div className="min-w-0 flex-1">
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {c.createError}: {error}
                </p>
              ) : busy && !template ? (
                <Quiet role="status">{c.designing(name.trim())}</Quiet>
              ) : null}
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              {c.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={!ready}>
              {c.addToTeam(name.trim())}
            </Button>
          </footer>
        </form>
      </div>
    </div>
  )
}
