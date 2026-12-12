/**
 * What an agenda needs before it may start, checked when it is called and before any model call:
 * something published to review, the owner's word on a launch, a competitors document and the
 * competitors to follow. A refusal is one sentence the owner can act on.
 */
import { and, eq } from 'drizzle-orm'

import { LAUNCH_CONTEXT_MIN, type MeetingAgenda } from '../../shared/meetings'
import { publishedByDay } from '../analytics/published'
import type { Database } from '../db'
import { documents } from '../db/schema'
import { readProfile } from '../geo/store'
import { DEADLINE_DAYS } from './rounds'

/** The days a published review looks back. */
export const REVIEW_DAYS = 28

/** Days after the launch its actions may still be judged: the launch week and the one after. */
export const LAUNCH_MEASURE_DAYS = 14

const DAY_MS = 86_400_000
const dayOf = (d: Date) => d.toISOString().slice(0, 10)

/** Days from `today` to `launchDate`, both `YYYY-MM-DD`. */
export function daysUntil(launchDate: string, today: string): number {
  return Math.round(
    (Date.parse(`${launchDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS,
  )
}

/**
 * The longest deadline a launch meeting's actions may take: the launch, then the two weeks that
 * judge it, within the deadlines any action may take.
 */
export function launchDeadlineMax(launchDate: string, today: string): number {
  return Math.min(
    DEADLINE_DAYS.max,
    Math.max(DEADLINE_DAYS.min, daysUntil(launchDate, today) + LAUNCH_MEASURE_DAYS),
  )
}

export type AgendaRequest = {
  projectId: string
  agenda: MeetingAgenda
  context?: string
  launchDate?: string
}

/** Why the agenda cannot start now, or null when it can. */
export async function agendaRefusal(
  db: Database,
  input: AgendaRequest,
  now: Date,
): Promise<string | null> {
  if (input.launchDate && input.agenda !== 'launch') {
    return 'A launch date is only for the launch agenda.'
  }
  switch (input.agenda) {
    case 'published-review': {
      const from = dayOf(new Date(now.getTime() - REVIEW_DAYS * DAY_MS))
      const days = await publishedByDay(db, input.projectId, from, dayOf(now))
      return days.some((d) => d.published > 0)
        ? null
        : `Nothing was published in the last ${REVIEW_DAYS} days, so there is nothing to review.`
    }
    case 'launch': {
      const said = input.context?.trim() ?? ''
      if (said.length < LAUNCH_CONTEXT_MIN) {
        return `A launch meeting needs to know what launches, when and where: write at least ${LAUNCH_CONTEXT_MIN} characters of context (${said.length} now).`
      }
      if (input.launchDate && daysUntil(input.launchDate, dayOf(now)) < 0) {
        return `The launch date ${input.launchDate} has passed; give the day it launches, today or later.`
      }
      return null
    }
    case 'competition': {
      const [doc] = await db
        .select({ state: documents.state })
        .from(documents)
        .where(and(eq(documents.projectId, input.projectId), eq(documents.kind, 'competitors')))
      if (doc?.state !== 'ready') {
        return `Write the competitors document first (it is ${doc ? doc.state : 'not written'}): start_task write-documents competitors.`
      }
      const profile = await readProfile(db, input.projectId)
      if (!profile?.competitors.length) {
        return 'The GEO profile has no competitors to follow: list them on the GEO screen, or run GEO once so it reads them from the competitors document.'
      }
      return null
    }
    default:
      return null
  }
}
