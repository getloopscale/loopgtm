import { Alert, Button } from '@getloopscale/ui'
import { BotFace, type BotFaceMood } from 'loopzero-ui/bot-face'
import { ArrowUpRight, Check, LoaderCircle, Play, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import { type BotDoing, DOING_FACE } from '../../shared/bot-doing'
import { botFace } from '../../shared/bot-look'
import type { BotsView, BotView } from '../../shared/panel'
import {
  isWeekActive,
  WEEK_STEP_BOT,
  WEEK_STEP_KEYS,
  type WeekRun,
  type WeekStep,
  type WeekSummary,
} from '../../shared/week'
import { useWeek } from '../hooks/use-week'
import { useCopy } from '../lib/copy'
import type { Copy } from '../lib/copy/en'
import { useResource } from '../lib/live'

type W = Copy['week']

/** The stage of each preset bot, for its face before the team is read. */
const PRESET_STAGE: Record<string, string> = {
  scout: 'trends',
  atlas: 'research',
  compass: 'strategy',
  quill: 'content',
}

type Face = Pick<BotView, 'handle' | 'stage' | 'preset' | 'look'> & { name: string }

function faceOf(handle: string, team: BotView[] | undefined): Face {
  const bot = team?.find((b) => b.handle === handle)
  if (bot) return bot
  return {
    handle,
    name: handle.charAt(0).toUpperCase() + handle.slice(1),
    stage: PRESET_STAGE[handle] ?? 'custom',
    preset: true,
    look: null,
  }
}

const MOOD: Record<WeekStep['state'], BotFaceMood> = {
  waiting: 'idle',
  running: 'thinking',
  done: 'happy',
  failed: 'idle',
}

/** What each step has its bot act out while it runs. */
const STEP_DOING: Record<WeekStep['key'], BotDoing> = {
  crawler: 'reading',
  strategy: 'writing',
  news: 'searching',
  'seo-audit': 'reading',
  geo: 'numbers',
  x: 'writing',
  linkedin: 'writing',
  writer: 'writing',
  meeting: 'meeting',
}

/** The faces of the team that works a week, side by side, before the first press. */
function TeamFaces({ team }: { team: BotView[] | undefined }) {
  const handles = [...new Set(WEEK_STEP_KEYS.map((k) => WEEK_STEP_BOT[k]))]
  return (
    <div aria-hidden className="flex -space-x-2">
      {handles.map((handle) => (
        <span key={handle} className="rounded-full bg-card p-0.5 ring-2 ring-card">
          <BotFace look={botFace(faceOf(handle, team))} seed={handle} size={34} />
        </span>
      ))}
    </div>
  )
}

function StepState({ step, w }: { step: WeekStep; w: W }) {
  switch (step.state) {
    case 'running':
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-primary">
          <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
          {w.state.running}
        </span>
      )
    case 'done':
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-success">
          <Check aria-hidden className="size-3.5" />
          {w.state.done}
        </span>
      )
    case 'failed':
      return (
        <span className="flex items-center gap-1.5 text-xs font-medium text-destructive">
          <X aria-hidden className="size-3.5" />
          {w.state.failed}
        </span>
      )
    case 'waiting':
      return <span className="text-xs text-muted-foreground">{w.state.waiting}</span>
  }
}

/** One row per step: who works, on what, and how it went in the agent's own words. */
function Timeline({ run, team, w }: { run: WeekRun; team: BotView[] | undefined; w: W }) {
  return (
    <ol aria-label={w.heading} className="divide-y divide-border">
      {run.steps.map((step) => {
        const face = faceOf(step.bot, team)
        const running = step.state === 'running'
        return (
          <li
            key={step.key}
            data-step={step.key}
            data-state={step.state}
            className={`relative flex items-start gap-3 px-4 py-2.5 transition-colors ${
              running
                ? 'bg-primary/5 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-primary'
                : ''
            } ${step.state === 'waiting' ? 'opacity-55' : ''}`}
          >
            <BotFace
              look={botFace(face)}
              seed={face.handle}
              size={36}
              mood={MOOD[step.state]}
              activity={running ? DOING_FACE[STEP_DOING[step.key]] : undefined}
              className="mt-0.5 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="font-semibold">{face.name}</span>{' '}
                <span className="text-foreground/80">{w.steps[step.key]}</span>
              </p>
              {step.state === 'done' && step.result ? (
                <p className="line-clamp-2 text-xs text-muted-foreground">{step.result}</p>
              ) : null}
              {step.state === 'failed' && step.error ? (
                <p className="line-clamp-2 text-xs text-destructive">{step.error}</p>
              ) : null}
            </div>
            <div className="shrink-0 pt-0.5">
              <StepState step={step} w={w} />
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** What the week produced, each number a way to where it lives. */
function Result({ summary, w }: { summary: WeekSummary; w: W }) {
  const tiles = [
    {
      to: '/queue',
      value: String(summary.cardsWaiting),
      label: w.summary.cards(summary.cardsWaiting),
    },
    {
      to: '/strategy',
      value: String(summary.documentsReady),
      label: w.summary.documents(summary.documentsReady),
    },
    summary.seoFindings === null
      ? { to: '/seo', value: '–', label: w.summary.noSeo }
      : {
          to: '/seo',
          value: String(summary.seoFindings),
          label: w.summary.seo(summary.seoFindings),
        },
    summary.geo === null
      ? { to: '/geo', value: '–', label: w.summary.noGeo }
      : { to: '/geo', value: String(summary.geo.cited), label: w.summary.geo(summary.geo.asked) },
  ]
  return (
    <ul className="grid grid-cols-2 gap-px border-b border-border bg-border lg:grid-cols-4">
      {tiles.map((tile) => (
        <li key={tile.to} className="bg-card">
          <Link
            to={tile.to}
            className="group flex h-full flex-col gap-1 px-4 py-3 transition-colors hover:bg-muted/50"
          >
            <span className="font-mono text-2xl font-semibold tabular-nums">{tile.value}</span>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              {tile.label}
              <ArrowUpRight
                aria-label={w.summary.open}
                className="size-3 opacity-0 transition-opacity group-hover:opacity-100"
              />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/**
 * "Run the week" on the Overview: one press, and the team works through the week one agent after
 * the other while the rows follow it; at the end, what the week produced. Nothing is published.
 */
export function RunWeek({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const w = t.week
  const week = useWeek()
  const team = useResource<BotsView>(`/api/projects/${projectId}/bots`, { everyMs: 60_000 })
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | undefined>(undefined)
  const run = week.projectId === projectId ? week.run : undefined
  const active = run ? isWeekActive(run.state) : false
  const done = run?.steps.filter((s) => s.state === 'done' || s.state === 'failed').length ?? 0
  const failed = run?.steps.filter((s) => s.state === 'failed').length ?? 0
  const finished = run && !active

  async function press() {
    setStarting(true)
    setStartError(undefined)
    try {
      await week.start()
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error))
    } finally {
      setStarting(false)
    }
  }

  const status = !run
    ? null
    : run.state === 'queued'
      ? w.queued
      : run.state === 'running'
        ? w.running(done, run.steps.length)
        : null

  return (
    <section
      aria-label={w.heading}
      data-week-state={run?.state ?? 'none'}
      className="w-full overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-center gap-4 px-4 py-4">
        <TeamFaces team={team.data?.bots} />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold tracking-tight">
            {finished ? (run.state === 'done' ? w.ready : w.failed) : w.heading}
          </h2>
          <p className="text-sm text-muted-foreground">
            {finished && run.state === 'done'
              ? failed > 0
                ? `${w.readyLede} ${w.someFailed(failed)}`
                : w.readyLede
              : finished
                ? (run.error ?? w.lede)
                : (status ?? w.lede)}
          </p>
        </div>
        <Button onClick={() => void press()} disabled={active || starting}>
          {active || starting ? (
            <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          ) : (
            <Play aria-hidden className="size-4" />
          )}
          {starting ? w.starting : finished ? w.again : w.run}
        </Button>
      </div>
      {active && run ? (
        <div
          role="progressbar"
          aria-label={w.heading}
          aria-valuemin={0}
          aria-valuemax={run.steps.length}
          aria-valuenow={done}
          className="h-1 w-full bg-muted"
        >
          <div
            className="h-full bg-primary transition-[width] duration-700 ease-out"
            style={{ width: `${(Math.max(done, 0.35) / run.steps.length) * 100}%` }}
          />
        </div>
      ) : null}
      {startError ? (
        <div className="px-4 pb-3">
          <Alert intent="destructive" title={w.startError} description={startError} />
        </div>
      ) : null}
      {finished && run.state === 'done' && run.summary ? (
        <div className="border-t border-border">
          <Result summary={run.summary} w={w} />
        </div>
      ) : null}
      {run ? (
        <div className={finished && run.summary ? '' : 'border-t border-border'}>
          <Timeline run={run} team={team.data?.bots} w={w} />
        </div>
      ) : null}
    </section>
  )
}
