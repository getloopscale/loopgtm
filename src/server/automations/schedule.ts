import { CronExpressionParser } from 'cron-parser'

/** An automation runs an agent, and each run calls a model; more than once an hour is a mistake. */
const MIN_GAP_MS = 3600_000
/** Fire times checked when measuring how often a schedule fires. */
const GAPS_CHECKED = 24

/**
 * The latest time the schedule fired after `since` and up to `now`, or null. Several missed fire
 * times (the server was down) give one run, at the latest, so a backlog never runs in a burst.
 */
export function dueFire(schedule: string, timezone: string, since: Date, now: Date): Date | null {
  const latest = CronExpressionParser.parse(schedule, { currentDate: now, tz: timezone })
    .prev()
    .toDate()
  return latest > since ? latest : null
}

/** Why a schedule cannot be saved, or null when it can. */
export function validateSchedule(schedule: string, timezone: string): string | null {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
  } catch {
    return `Unknown time zone "${timezone}". Use an IANA name such as "America/Sao_Paulo".`
  }
  if (schedule.trim().split(/\s+/).length !== 5) {
    return `The schedule "${schedule}" is not a five field cron expression such as "0 9 * * 1-5".`
  }
  let fires: Date[]
  try {
    const expr = CronExpressionParser.parse(schedule, { tz: timezone })
    fires = Array.from({ length: GAPS_CHECKED + 1 }, () => expr.next().toDate())
  } catch (error) {
    return `The schedule "${schedule}" is not valid: ${error instanceof Error ? error.message : error}`
  }
  for (let i = 1; i < fires.length; i++) {
    if (fires[i]!.getTime() - fires[i - 1]!.getTime() < MIN_GAP_MS) {
      return 'An automation runs at most once an hour.'
    }
  }
  return null
}
