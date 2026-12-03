/**
 * The dates of the calendar page, in the browser's own time zone: a day is a local day, a week starts on
 * Monday, and a month shows every week it touches. Nothing here knows about cards.
 */

export type CalendarView = 'month' | 'week'

/** Midnight of the day `date` falls on. */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** The same time of day, `days` days later (or earlier), across a change of summer time too. */
export function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/** Midnight of the Monday of the week `date` falls in. */
export function startOfWeek(date: Date): Date {
  const day = startOfDay(date)
  return addDays(day, -((day.getDay() + 6) % 7))
}

/** The days a view shows around `anchor`: whole weeks, from Monday to Sunday. `to` is the day after the last. */
export function periodOf(view: CalendarView, anchor: Date): { from: Date; to: Date; days: Date[] } {
  const from =
    view === 'week'
      ? startOfWeek(anchor)
      : startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  const to =
    view === 'week'
      ? addDays(from, 7)
      : addDays(startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)), 7)
  const days: Date[] = []
  for (let day = from; day < to; day = addDays(day, 1)) days.push(day)
  return { from, to, days }
}

/** The anchor of the period before or after the one `anchor` is in. */
export function shiftPeriod(view: CalendarView, anchor: Date, direction: 1 | -1): Date {
  if (view === 'week') return addDays(anchor, 7 * direction)
  return new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A local day as `YYYY-MM-DD`, the key cards are grouped by and the form the address keeps. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The local day a `YYYY-MM-DD` key names, or undefined for anything else. */
export function fromDayKey(key: string | null): Date | undefined {
  const match = key?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return undefined
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** `at` moved to `day`, keeping its local time of day: what dropping a card on another day means. */
export function moveToDay(at: Date, day: Date): Date {
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    at.getHours(),
    at.getMinutes(),
    at.getSeconds(),
  )
}

/** The value a `datetime-local` field shows for `date`, in local time. */
export function toLocalInput(date: Date): string {
  return `${dayKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The moment a `datetime-local` field holds, read as local time; undefined while it is empty or partial. */
export function fromLocalInput(value: string): Date | undefined {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)
  if (!match) return undefined
  const [, y, m, d, h, min] = match.map(Number)
  return new Date(y!, m! - 1, d!, h!, min!)
}

/** Whether two dates fall on the same local day. */
export const sameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime()
