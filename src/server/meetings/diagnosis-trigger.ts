/**
 * The daily diagnosis calls a weekly-diagnosis meeting on its own when a marketing number is in
 * trouble. This is the meeting's own rule, apart from the Overview's level: a failed run or card,
 * or ChatGPT not connected, is operational and is fixed by hand, not by a meeting of bots.
 */
import type { OverviewAreas, OverviewView } from '../../shared/panel'
import type { Database } from '../db'
import { DuplicateTriggerError, startMeeting } from './start'

/** The signals that make the diagnosis call a meeting, as the Overview names its findings. */
export type MarketingSignal = 'visits_fell' | 'ai_not_cited' | 'position_worse'

/**
 * The marketing signals of a diagnosis: visits fell by `VISITS_FALL` or more, AI assistants cite
 * the site in none of their answers, or the Google position got worse by `POSITION_WORSE_BY` or
 * more. Read from the areas, which carry the Overview's own thresholds.
 */
export function marketingCritical(areas: OverviewAreas): MarketingSignal[] {
  const signals: MarketingSignal[] = []
  if (areas.visits.code === 'falling') signals.push('visits_fell')
  if (areas.ai.code === 'absent') signals.push('ai_not_cited')
  if (areas.google.code === 'position_worse') signals.push('position_worse')
  return signals
}

/** The UTC day of a moment, as a trigger key names it. */
export function diagnosisKey(now: Date): string {
  return `diagnosis:${now.toISOString().slice(0, 10)}`
}

export type DiagnosisTriggerDeps = {
  now: Date
  /** The projects to diagnose. */
  projectIds: () => Promise<string[]>
  overview: (projectId: string) => Promise<OverviewView>
  /** Whether the bots' model is connected; without it no meeting can run. */
  chatgptConnected: () => boolean
  enqueue: (meetingId: string, projectId: string) => Promise<unknown>
  log: (line: string) => void
}

/**
 * Calls one weekly-diagnosis meeting for each project whose diagnosis holds a marketing signal, at
 * most one per project per UTC day: a key already used is logged as skipped. Every project is
 * tried; the first other failure is thrown once all were. Returns how many meetings started.
 */
export async function diagnosisMeetings(db: Database, deps: DiagnosisTriggerDeps): Promise<number> {
  if (!deps.chatgptConnected()) {
    deps.log(
      JSON.stringify({ event: 'diagnosis_meeting_skipped', reason: 'chatgpt_not_connected' }),
    )
    return 0
  }
  const triggerKey = diagnosisKey(deps.now)
  let started = 0
  let firstError: unknown
  for (const projectId of await deps.projectIds()) {
    try {
      const { diagnosis } = await deps.overview(projectId)
      const signals = marketingCritical(diagnosis.areas)
      if (signals.length === 0) continue
      const headline = diagnosis.headline.map((f) => f.code).join(', ')
      await startMeeting(
        db,
        {
          projectId,
          agenda: 'weekly-diagnosis',
          trigger: 'diagnosis',
          triggerKey,
          requestedBy: 'cron',
          origin: { channel: 'cron', chatKey: null },
          context: `Called by the daily diagnosis for ${signals.join(', ')}. The Overview headline: ${headline}.`,
        },
        (meetingId) => deps.enqueue(meetingId, projectId),
        deps.now,
      )
      started += 1
    } catch (error) {
      if (error instanceof DuplicateTriggerError) {
        deps.log(
          JSON.stringify({ event: 'diagnosis_meeting_skipped', projectId, reason: error.message }),
        )
        continue
      }
      firstError ??= error
    }
  }
  if (firstError !== undefined) throw firstError
  return started
}
