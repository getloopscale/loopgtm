import { Button } from '@getloopscale/ui'
import { useState, type FormEvent } from 'react'

import type { BotLook } from '../../shared/bot-look'
import type { BotView } from '../../shared/panel'
import { START_TASKS } from '../../shared/tasks'
import { Quiet } from '../components/ui/Surface'
import { patch } from '../lib/api'
import { useCopy } from '../lib/copy'
import { LookPicker } from './LookPicker'
import { mascotLook } from './mascot-look'
import { Mascot } from './Mascot'

const FIELD = 'rounded-md border border-border bg-background px-3 py-2 text-sm'

/** Where the owner changes a bot's name, face, role, voice and what it does. */
export function BotProfile({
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
  const drawn = mascotLook(bot)
  const [name, setName] = useState(bot.name)
  const [role, setRole] = useState(bot.role)
  const [voice, setVoice] = useState(bot.voice)
  const [instructions, setInstructions] = useState(bot.instructions)
  const [tasks, setTasks] = useState<string[]>(bot.tasks)
  // A bot with no face picked yet shows the one it is drawn with, so the picker starts from it.
  const [look, setLook] = useState<BotLook>(
    bot.look ?? { shape: drawn.shape, color: drawn.colorName },
  )
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string>()

  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setSaved(false)
    setError(undefined)
    try {
      await patch(`${base}/bots/${bot.handle}`, { name, role, voice, instructions, look, tasks })
      await onSaved()
      setSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // The columns follow the room the conversation has, not the window: it is narrow beside the list.
  return (
    <div className="@container">
      <form
        onSubmit={save}
        onChange={() => setSaved(false)}
        className="grid gap-5 p-4 @2xl:grid-cols-[19rem_minmax(0,1fr)]"
      >
        <div className="flex flex-col items-center gap-4">
          <div className="flex size-32 items-center justify-center rounded-full bg-muted/60">
            <Mascot bot={{ ...bot, look }} size={100} morph followPointer />
          </div>
          <LookPicker look={look} onChange={setLook} name={`profile-${bot.handle}`} />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{c.name}</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              required
              className={`h-9 ${FIELD}`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{c.role}</span>
            <input
              value={role}
              onChange={(e) => setRole(e.target.value)}
              maxLength={200}
              required
              className={`h-9 ${FIELD}`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{c.voice}</span>
            <textarea
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
              rows={2}
              maxLength={4000}
              required
              className={FIELD}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{c.instructions}</span>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              rows={6}
              maxLength={4000}
              required
              className={FIELD}
            />
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-xs text-muted-foreground">{c.tasks}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {START_TASKS.map((task) => (
                <label key={task} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={tasks.includes(task)}
                    onChange={(e) =>
                      setTasks(
                        e.target.checked ? [...tasks, task] : tasks.filter((x) => x !== task),
                      )
                    }
                  />
                  <span>{task}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="sm" disabled={busy}>
              {c.save}
            </Button>
            {saved ? <Quiet role="status">{c.saved}</Quiet> : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {c.saveError}: {error}
              </p>
            ) : null}
          </div>
        </div>
      </form>
    </div>
  )
}
