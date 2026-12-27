import { Alert, Badge, Button } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { History, Workflow } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'

import {
  NO_CHANNEL,
  type AgentView,
  type AutomationInput,
  type AutomationRunView,
  type AutomationView,
  type AutomationsView,
  type ProjectView,
} from '../../shared/panel'
import { ProjectScope } from '../components/ProjectScope'
import { ScheduleFields } from '../components/ScheduleFields'
import { PageHeader, Quiet, READABLE, STACK, Surface, type Tone } from '../components/ui/Surface'
import { put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'
import { browserTimeZone, cronOf, describeSchedule, presetOf, type Preset } from '../lib/schedule'

/** How often the automations are read again: a run that is due shows up without a reload. */
export const AUTOMATIONS_EVERY_MS = 15_000

/** One place an automation can be: an agent and one of its channels, or `none` for an agent that posts nothing. */
export type Slot = { agent: AgentView; channel: string; automation: AutomationView | undefined }

/** Every agent and channel an automation can exist for, each with the automation saved for it, if any. */
export function slotsOf(view: AutomationsView): Slot[] {
  return view.agents.flatMap((agent) =>
    (agent.channels.length === 0 ? [NO_CHANNEL] : agent.channels).map((channel) => ({
      agent,
      channel,
      automation: view.automations.find((a) => a.agent === agent.name && a.channel === channel),
    })),
  )
}

const RUN_TONE: Record<
  AutomationRunView['state'],
  'outline' | 'primary' | 'success' | 'destructive'
> = {
  queued: 'outline',
  running: 'primary',
  done: 'success',
  failed: 'destructive',
}

function RunRow({ run }: { run: AutomationRunView }) {
  const { t, language } = useCopy()
  const seconds =
    run.startedAt && run.finishedAt
      ? Math.max(0, Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000))
      : null
  return (
    <li className="space-y-1 px-4 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={RUN_TONE[run.state]} className="whitespace-nowrap">
          {t.automations.runState[run.state]}
        </Badge>
        <span className="font-mono text-[11px] text-muted-foreground">
          <MetaLine
            items={[
              `${t.automations.scheduledFor} ${dateTime(run.scheduledFor, language)}`,
              seconds !== null && t.automations.took(seconds),
            ]}
          />
        </span>
      </div>
      {run.error ? (
        <p className="break-words text-destructive">{run.error}</p>
      ) : run.result ? (
        <p className="break-words">{run.result}</p>
      ) : null}
    </li>
  )
}

/** The form that sets when one agent runs. */
function ScheduleForm({
  slot,
  onSave,
  onCancel,
}: {
  slot: Slot
  onSave: (input: AutomationInput) => Promise<void>
  onCancel: () => void
}) {
  const { t } = useCopy()
  const a = t.automations
  const saved = slot.automation
  const [preset, setPreset] = useState<Preset>(() => {
    const p = presetOf(saved?.schedule ?? null)
    // A new automation opens on a daily run, the choice most owners want.
    return saved ? p : { kind: 'daily', time: '09:00' }
  })
  const [timezone, setTimezone] = useState(saved?.timezone ?? browserTimeZone())
  const [enabled, setEnabled] = useState(saved?.enabled ?? true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const hasChannel = slot.channel !== NO_CHANNEL
  const id = `${slot.agent.name}-${slot.channel}`

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave({
        agent: slot.agent.name,
        channel: slot.channel,
        schedule: cronOf(preset),
        timezone: timezone.trim(),
        enabled,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label={a.form(t.agents[slot.agent.name]?.label ?? slot.agent.label)}
      className="space-y-3 border-t border-border bg-muted/30 px-4 py-3"
    >
      <ScheduleFields
        id={id}
        preset={preset}
        onPreset={setPreset}
        timezone={timezone}
        onTimezone={setTimezone}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="size-4 accent-primary"
        />
        {a.enabled}
      </label>
      {hasChannel ? (
        <p className={`text-xs text-muted-foreground ${READABLE}`}>{a.queueNote}</p>
      ) : null}
      {error ? <Alert intent="destructive" title={a.saveError} description={error} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {a.save}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {a.cancel}
        </Button>
      </div>
    </form>
  )
}

/** One agent: when it runs, whether it is on, its form, and its latest runs. */
function AgentCard({
  slot,
  onSave,
}: {
  slot: Slot
  onSave: (input: AutomationInput) => Promise<void>
}) {
  const { t, language } = useCopy()
  const a = t.automations
  const [editing, setEditing] = useState(false)
  const [toggleError, setToggleError] = useState<string | null>(null)
  const auto = slot.automation
  const name = t.agents[slot.agent.name]?.label ?? slot.agent.label
  const about = t.agents[slot.agent.name]?.about
  const tone: Tone = !auto ? 'neutral' : auto.enabled && auto.schedule ? 'success' : 'neutral'
  const state = !auto ? a.notSet : auto.enabled ? a.on : a.off
  const runs = auto?.runs ?? []

  async function toggle() {
    if (!auto) return
    setToggleError(null)
    try {
      await onSave({
        agent: auto.agent,
        channel: auto.channel,
        schedule: auto.schedule,
        timezone: auto.timezone,
        enabled: !auto.enabled,
      })
    } catch (e) {
      setToggleError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <Surface title={name} icon={Workflow} tone={tone}>
      {about ? <p className="px-4 pt-3 text-sm text-muted-foreground">{about}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 text-sm">
          <p className="font-medium">
            <Badge
              variant={auto?.enabled ? 'success' : 'outline'}
              className="mr-2 whitespace-nowrap align-middle"
            >
              {state}
            </Badge>
            {describeSchedule(auto?.schedule ?? null, t, language)}
            {auto?.schedule ? (
              <span className="font-normal text-muted-foreground"> {a.inZone(auto.timezone)}</span>
            ) : null}
          </p>
          {slot.channel !== NO_CHANNEL ? (
            <p className="font-mono text-[11px] text-muted-foreground">
              {a.channel(t.channels[slot.channel] ?? slot.channel)}
            </p>
          ) : null}
        </div>
        {!editing ? (
          <div className="flex flex-wrap gap-2">
            {auto ? (
              <Button size="sm" variant="secondary" onClick={toggle}>
                {auto.enabled ? a.turnOff : a.turnOn}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={auto ? 'ghost' : 'secondary'}
              onClick={() => setEditing(true)}
            >
              {a.edit}
            </Button>
          </div>
        ) : null}
      </div>
      {toggleError ? (
        <div className="px-4 pb-3">
          <Alert intent="destructive" title={a.saveError} description={toggleError} />
        </div>
      ) : null}
      {editing ? (
        <ScheduleForm
          slot={slot}
          onSave={async (input) => {
            await onSave(input)
            setEditing(false)
          }}
          onCancel={() => setEditing(false)}
        />
      ) : null}
      <div className="border-t border-border">
        <h3 className="flex items-center gap-1.5 px-4 pt-2.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          <History aria-hidden className="size-3.5" />
          {a.runs}
        </h3>
        {runs.length === 0 ? (
          <Quiet>{a.noRuns}</Quiet>
        ) : (
          <ul aria-label={`${a.runs}: ${name}`} className="divide-y divide-border">
            {runs.map((run) => (
              <RunRow key={run.id} run={run} />
            ))}
          </ul>
        )}
      </div>
    </Surface>
  )
}

function ProjectAutomations({ project, choice }: { project: ProjectView; choice: ReactNode }) {
  const { t } = useCopy()
  const path = `/api/projects/${project.id}/automations`
  const view = useResource<AutomationsView>(path, { everyMs: AUTOMATIONS_EVERY_MS })

  async function save(input: AutomationInput) {
    try {
      await put(path, input)
    } finally {
      await view.refresh()
    }
  }

  if (!view.data) {
    return view.error ? (
      <Alert intent="destructive" title={t.automations.loadError} description={view.error} />
    ) : (
      <Surface label={t.automations.agents}>
        <Quiet role="status">{t.automations.loading}</Quiet>
      </Surface>
    )
  }
  return (
    <>
      <div className="flex justify-end">{choice}</div>
      {view.error ? (
        <Alert intent="destructive" title={t.automations.loadError} description={view.error} />
      ) : null}
      <div className="grid gap-4 xl:grid-cols-2">
        {slotsOf(view.data).map((slot) => (
          <AgentCard key={`${slot.agent.name}:${slot.channel}`} slot={slot} onSave={save} />
        ))}
      </div>
    </>
  )
}

/** When each agent of a project runs by itself, and what its runs did. */
export default function AutomationsPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.automations.heading} lede={t.automations.lede} />
      <ProjectScope label={t.automations.agents} empty={t.automations.noProject}>
        {({ project, choice }) => (
          <ProjectAutomations key={project.id} project={project} choice={choice} />
        )}
      </ProjectScope>
    </div>
  )
}
