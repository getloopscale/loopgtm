import { Input } from '@getloopscale/ui'

import { useCopy } from '../lib/copy'
import { cronOf, timeZones, weekdayName, type Preset, type PresetKind } from '../lib/schedule'
import { READABLE } from './ui/Surface'

const ALL_KINDS: readonly PresetKind[] = ['manual', 'daily', 'weekdays', 'weekly', 'custom']

/**
 * When something runs: a preset (every day, weekdays, one day a week) or a cron expression, and the
 * time zone it is read in. Shared by the automations and the bot routines.
 */
export function ScheduleFields({
  id,
  preset,
  onPreset,
  timezone,
  onTimezone,
  kinds = ALL_KINDS,
}: {
  /** Prefix of the ids that tie each hint to its field. */
  id: string
  preset: Preset
  onPreset: (preset: Preset) => void
  timezone: string
  onTimezone: (timezone: string) => void
  /** The choices offered; a routine always has a schedule, so it leaves out `manual`. */
  kinds?: readonly PresetKind[]
}) {
  const { t, language } = useCopy()
  const a = t.automations
  const time = 'time' in preset ? preset.time : '09:00'

  function choose(kind: PresetKind) {
    if (kind === 'manual') onPreset({ kind })
    else if (kind === 'custom') onPreset({ kind, cron: cronOf(preset) ?? '0 9 * * *' })
    else if (kind === 'weekly') onPreset({ kind, day: 'day' in preset ? preset.day : 1, time })
    else onPreset({ kind, time })
  }

  const field = 'block space-y-1 text-sm'
  const select =
    'h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground'
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={field}>
          <span className="text-muted-foreground">{a.when}</span>
          <select
            value={preset.kind}
            onChange={(e) => choose(e.target.value as PresetKind)}
            className={select}
          >
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {a.presets[kind]}
              </option>
            ))}
          </select>
        </label>
        {preset.kind === 'weekly' ? (
          <label className={field}>
            <span className="text-muted-foreground">{a.day}</span>
            <select
              value={preset.day}
              onChange={(e) => onPreset({ ...preset, day: Number(e.target.value) })}
              className={select}
            >
              {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                <option key={day} value={day}>
                  {weekdayName(day, language)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {preset.kind === 'daily' || preset.kind === 'weekdays' || preset.kind === 'weekly' ? (
          <label className={field}>
            <span className="text-muted-foreground">{a.time}</span>
            <Input
              type="time"
              required
              value={preset.time}
              onChange={(e) => onPreset({ ...preset, time: e.target.value })}
            />
          </label>
        ) : null}
        {preset.kind === 'custom' ? (
          <div className={`${field} sm:col-span-2`}>
            <label className={field}>
              <span className="text-muted-foreground">{a.cron}</span>
              <Input
                required
                value={preset.cron}
                onChange={(e) => onPreset({ kind: 'custom', cron: e.target.value })}
                aria-describedby={`${id}-cron-hint`}
                className="font-mono"
              />
            </label>
            <p id={`${id}-cron-hint`} className="text-xs text-muted-foreground">
              {a.cronHint}
            </p>
          </div>
        ) : null}
      </div>
      {preset.kind !== 'manual' ? (
        <div className={`${field} ${READABLE}`}>
          <label className={field}>
            <span className="text-muted-foreground">{a.timezone}</span>
            <Input
              required
              list={`${id}-zones`}
              value={timezone}
              onChange={(e) => onTimezone(e.target.value)}
              aria-describedby={`${id}-zone-hint`}
            />
          </label>
          <datalist id={`${id}-zones`}>
            {timeZones().map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
          <p id={`${id}-zone-hint`} className="text-xs text-muted-foreground">
            {a.timezoneHint}
          </p>
        </div>
      ) : null}
    </>
  )
}
