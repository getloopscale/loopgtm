import type { Language } from './copy'
import type { Copy } from './copy/en'

/**
 * The schedules an owner picks without writing cron, and the cron each one stands for. Anything else is
 * kept as written, in the advanced field.
 */
export type Preset =
  | { kind: 'manual' }
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  | { kind: 'weekly'; day: number; time: string }
  | { kind: 'custom'; cron: string }

export type PresetKind = Preset['kind']

const pad = (n: number) => String(n).padStart(2, '0')

/** `09:30` from the minute and hour fields of a cron, or null when they are not plain numbers. */
function timeOf(minute: string, hour: string): string | null {
  if (!/^\d{1,2}$/.test(minute) || !/^\d{1,2}$/.test(hour)) return null
  const m = Number(minute)
  const h = Number(hour)
  return m < 60 && h < 24 ? `${pad(h)}:${pad(m)}` : null
}

/** The preset a stored schedule is, so the form opens on the choice the owner made. */
export function presetOf(schedule: string | null): Preset {
  if (schedule === null) return { kind: 'manual' }
  const fields = schedule.trim().split(/\s+/)
  if (fields.length !== 5) return { kind: 'custom', cron: schedule }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields as [
    string,
    string,
    string,
    string,
    string,
  ]
  const time = timeOf(minute, hour)
  if (!time || dayOfMonth !== '*' || month !== '*') return { kind: 'custom', cron: schedule }
  if (dayOfWeek === '*') return { kind: 'daily', time }
  if (dayOfWeek === '1-5') return { kind: 'weekdays', time }
  if (/^[0-6]$/.test(dayOfWeek)) return { kind: 'weekly', day: Number(dayOfWeek), time }
  if (dayOfWeek === '7') return { kind: 'weekly', day: 0, time }
  return { kind: 'custom', cron: schedule }
}

/** The cron a preset stands for, or null for an agent that runs only when asked. */
export function cronOf(preset: Preset): string | null {
  if (preset.kind === 'manual') return null
  if (preset.kind === 'custom') return preset.cron.trim()
  const [h, m] = preset.time.split(':').map(Number) as [number, number]
  const days = preset.kind === 'daily' ? '*' : preset.kind === 'weekdays' ? '1-5' : preset.day
  return `${m} ${h} * * ${days}`
}

/** The time zone of the browser, which is where the owner is. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/** The IANA time zones the browser knows, for the field's suggestions. */
export function timeZones(): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
  return supported ? supported('timeZone') : []
}

/** The name of a day of the week, 0 for Sunday as cron counts, in the owner's language. */
export function weekdayName(day: number, language: string): string {
  // 2026-11-29 was a Sunday.
  return new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 10, 29 + day)),
  )
}

/** A schedule in the owner's words. */
export function describeSchedule(schedule: string | null, t: Copy, language: Language): string {
  const preset = presetOf(schedule)
  const d = t.automations.describe
  switch (preset.kind) {
    case 'manual':
      return d.manual
    case 'daily':
      return d.daily(preset.time)
    case 'weekdays':
      return d.weekdays(preset.time)
    case 'weekly':
      return d.weekly(weekdayName(preset.day, language), preset.time)
    case 'custom': {
      const hourly = /^(\d{1,2}) \* \* \* \*$/.exec(preset.cron.trim())
      return hourly && Number(hourly[1]) < 60 ? d.hourly(Number(hourly[1])) : d.custom(preset.cron)
    }
  }
}
