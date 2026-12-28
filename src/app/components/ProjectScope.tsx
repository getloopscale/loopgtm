import { NativeSelect } from 'loopzero-ui/native-select'
import { Alert } from '@getloopscale/ui'
import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router'

import type { ProjectView } from '../../shared/panel'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'
import { useProjectChoice } from '../lib/project-choice'
import { Quiet, Surface } from './ui/Surface'

/** The projects, as a choice; one project needs no choice, only its name. */
export function ProjectChoice({
  projects,
  selected,
  onSelect,
}: {
  projects: ProjectView[]
  selected: ProjectView
  onSelect: (id: string) => void
}) {
  const { t } = useCopy()
  if (projects.length === 1) {
    return <span className="truncate font-mono text-[11px]">{selected.name}</span>
  }
  return (
    <label className="flex items-center gap-2">
      <span className="sr-only">{t.projects.choose}</span>
      <NativeSelect
        size="sm"
        value={selected.id}
        onChange={(e) => onSelect(e.target.value)}
        className="max-w-40"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
    </label>
  )
}

/**
 * The project a page is about: the one named by `?project=` in the address, else the one chosen
 * last in this browser, else the project the team lives in. The page
 * renders `children` with it once the projects are read, and says so when there is none. The
 * interface switches to the project's language.
 */
export function ProjectScope({
  label,
  empty,
  children,
}: {
  /** The name of the block shown while there is no project to show. */
  label: string
  /** What the page would show, said when there is no project yet. */
  empty: string
  children: (scope: { project: ProjectView; choice: ReactNode }) => ReactNode
}) {
  const { t, language, setLanguage } = useCopy()
  const projects = useResource<ProjectView[]>('/api/projects', { everyMs: 60_000 })
  const list = projects.data ?? []
  const { selected, choose } = useProjectChoice(list)
  // The interface speaks the project's language (module 22), like its agents and its content.
  const projectLanguage = selected?.language
  useEffect(() => {
    if (projectLanguage && projectLanguage !== language) setLanguage(projectLanguage)
  }, [projectLanguage, language, setLanguage])

  if (projects.error && !projects.data) {
    return <Alert intent="destructive" title={t.projects.loadError} description={projects.error} />
  }
  if (!projects.data) {
    return (
      <Surface label={label}>
        <Quiet role="status">{t.projects.loading}</Quiet>
      </Surface>
    )
  }
  if (!selected) {
    return (
      <Surface label={label} padded>
        <p className="text-sm text-muted-foreground">{empty}</p>
        <Link to="/projects" className="text-sm underline underline-offset-2">
          {t.strategy.addProject}
        </Link>
      </Surface>
    )
  }
  const choice = <ProjectChoice projects={list} selected={selected} onSelect={choose} />
  return <>{children({ project: selected, choice })}</>
}
