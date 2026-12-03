import type { Language } from './copy'

/** A moment as the owner reads it in their language: the date and the time of day. */
export function dateTime(iso: string, language: Language): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  )
}

/** The part of a page's address after its site: the path and the query, or `/` for the home page. */
export function pathOf(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return url
  }
}

/** The time of day of a moment, as a calendar cell shows it. */
export function timeOfDay(date: Date, language: Language): string {
  return new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(date)
}

/** A moment in few characters, for a number block: the short date and the time of day. */
export function shortDateTime(iso: string, language: Language): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(iso),
  )
}
