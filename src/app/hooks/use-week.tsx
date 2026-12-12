import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

import type { ProjectView } from '../../shared/panel'
import { isWeekActive, type WeekRun, type WeekStepKey } from '../../shared/week'
import { post } from '../lib/api'
import { useResource } from '../lib/live'
import type { Place } from '../components/shell/active'

/** How often the run is read while the team works, and while nothing runs (a run started elsewhere shows). */
export const WEEK_ACTIVE_EVERY_MS = 2_000
const WEEK_IDLE_EVERY_MS = 30_000

/** The place of the menu where the work of each step lands. */
export const WEEK_STEP_PLACE: Record<WeekStepKey, Place> = {
  news: 'overview',
  crawler: 'projects',
  strategy: 'strategy',
  'seo-audit': 'seo',
  geo: 'geo',
  x: 'queue',
  linkedin: 'queue',
  writer: 'queue',
  meeting: 'meetings',
}

export type Week = {
  /** The project the run belongs to: the one the Overview shows, else the first. */
  projectId: string | undefined
  run: WeekRun | null | undefined
  error: string | undefined
  /** The place of the menu the team is working in now, while a run is active. */
  workingIn: Place | undefined
  /** Presses "Run the week"; rejects with the API's message (a run already active, for one). */
  start: () => Promise<void>
  /** Follows another project, as the Overview does when the owner switches project. */
  follow: (projectId: string) => void
}

const NONE: Week = {
  projectId: undefined,
  run: undefined,
  error: undefined,
  workingIn: undefined,
  start: () => Promise.reject(new Error('Run the week is not available here')),
  follow: () => {},
}

const WeekContext = createContext<Week>(NONE)

/** The place of the step that is running, while the run is active. */
export function workingPlace(run: WeekRun | null | undefined): Place | undefined {
  if (!run || !isWeekActive(run.state)) return undefined
  const step = run.steps.find((s) => s.state === 'running')
  return step ? WEEK_STEP_PLACE[step.key] : undefined
}

/**
 * Reads the latest "Run the week" of one project for the whole panel, so the menu and the Overview
 * share one read: every two seconds while the team works, every half minute otherwise.
 */
export function WeekProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [followed, setFollowed] = useState<string | undefined>(undefined)
  const projects = useResource<ProjectView[]>('/api/projects', {
    everyMs: 60_000,
    enabled: enabled && !followed,
  })
  const projectId = followed ?? projects.data?.[0]?.id
  const [active, setActive] = useState(false)
  const week = useResource<WeekRun | null>(`/api/projects/${projectId ?? 'none'}/week`, {
    everyMs: active ? WEEK_ACTIVE_EVERY_MS : WEEK_IDLE_EVERY_MS,
    enabled: enabled && projectId !== undefined,
  })
  const run = projectId === undefined ? undefined : week.data
  const nowActive = run ? isWeekActive(run.state) : false
  if (nowActive !== active) setActive(nowActive)

  const refresh = week.refresh
  const start = useCallback(async () => {
    if (!projectId) throw new Error('There is no project to run the week on')
    await post<WeekRun>(`/api/projects/${projectId}/week`)
    await refresh()
  }, [projectId, refresh])

  const value = useMemo<Week>(
    () => ({
      projectId,
      run,
      error: week.error,
      workingIn: workingPlace(run),
      start,
      follow: setFollowed,
    }),
    [projectId, run, week.error, start],
  )
  return <WeekContext.Provider value={value}>{children}</WeekContext.Provider>
}

/** The shared "Run the week" state; outside the provider, nothing runs. */
export const useWeek = () => useContext(WeekContext)
