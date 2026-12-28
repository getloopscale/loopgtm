import { Button } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import {
  CircleCheck,
  LoaderCircle,
  type LucideIcon,
  OctagonAlert,
  TriangleAlert,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'

import type {
  OverviewAction,
  OverviewDiagnosis,
  OverviewFinding,
  SocialPlatform,
} from '../../../shared/panel'
import { isWeekActive } from '../../../shared/week'
import { useWeek } from '../../hooks/use-week'
import { useCopy } from '../../lib/copy'
import type { Copy } from '../../lib/copy/en'

type O = Copy['overview']

/** A finding of the diagnosis as a sentence in the owner's language. */
export function findingText(finding: OverviewFinding, o: O): string {
  const h = o.diagnosis.headline
  switch (finding.code) {
    case 'failed_runs':
      return h.failedRuns(finding.count)
    case 'failed_cards':
      return h.failedCards(finding.count)
    case 'agents_offline':
      return h.agentsOffline
    case 'cards_waiting':
      return h.cardsWaiting(finding.count)
    case 'visits_fell':
      return h.visitsFell(finding.percent, finding.recent, finding.previous)
    case 'visits_rose':
      return h.visitsRose(finding.percent, finding.recent, finding.previous)
    case 'no_publications':
      return h.noPublications(finding.previous)
    case 'no_signups':
      return h.noSignups(finding.visits)
    case 'low_ctr':
      return h.lowCtr(finding.impressions, finding.clicks)
    case 'position_worse':
      return h.positionWorse(finding.previous, finding.recent)
    case 'ai_not_cited':
      return h.aiNotCited(finding.asked)
    case 'audit_open':
      return h.auditOpen(finding.count)
    case 'source_missing':
      return h.sourceMissing(o.health.names[finding.area])
    case 'all_clear':
      return h.allClear
  }
}

/** An action as a title, a line of detail and the word on its button. */
export function actionText(
  action: OverviewAction,
  o: O,
): { title: string; detail: string; go: string } {
  const a = o.diagnosis.actions
  switch (action.kind) {
    case 'fix_failed_runs':
      return { ...a.fixFailedRuns, detail: a.fixFailedRuns.detail(action.count) }
    case 'fix_failed_cards':
      return { ...a.fixFailedCards, detail: a.fixFailedCards.detail(action.count) }
    case 'connect_chatgpt':
      return a.connectChatgpt
    case 'review_cards':
      return { ...a.reviewCards, title: a.reviewCards.title(action.count) }
    case 'publish':
      return { ...a.publish, detail: a.publish.detail(action.previous) }
    case 'connect_google':
      return { ...a.connectGoogle, detail: a.connectGoogle.detail[action.reason] }
    case 'connect_cloudflare':
      return a.connectCloudflare
    case 'get_cited':
      return { ...a.getCited, detail: a.getCited.detail(action.cited, action.asked) }
    case 'improve_search':
      return {
        ...a.improveSearch,
        detail: a.improveSearch.detail(action.impressions, action.clicks),
      }
    case 'fix_seo':
      return { ...a.fixSeo, title: a.fixSeo.title(action.count) }
    case 'check_signups':
      return { ...a.checkSignups, detail: a.checkSignups.detail(action.visits) }
    case 'connect_social':
      return {
        ...a.connectSocial,
        title: a.connectSocial.title(SOCIAL_NAMES[action.platform]),
      }
  }
}

const SOCIAL_NAMES: Record<SocialPlatform, string> = {
  linkedin: 'LinkedIn',
  x: 'X',
  tiktok: 'TikTok',
}

const LEVEL: Record<OverviewDiagnosis['level'], { icon: LucideIcon; className: string }> = {
  good: { icon: CircleCheck, className: 'bg-success/10 text-success' },
  attention: { icon: TriangleAlert, className: 'bg-warning/10 text-warning' },
  critical: { icon: OctagonAlert, className: 'bg-destructive/10 text-destructive' },
}

/** "Run the week" in place: it starts the team, and the progress panel shows above. */
function RunWeekButton({ label, onError }: { label: string; onError: (e: string) => void }) {
  const week = useWeek()
  const [starting, setStarting] = useState(false)
  const active = week.run ? isWeekActive(week.run.state) : false
  async function press() {
    setStarting(true)
    try {
      await week.start()
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    } finally {
      setStarting(false)
    }
  }
  return (
    <Button size="sm" onClick={() => void press()} disabled={active || starting}>
      {active || starting ? (
        <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
      ) : null}
      {label}
    </Button>
  )
}

/** The numbers the headline stands on, in one muted line. */
function facts(diagnosis: OverviewDiagnosis, o: O): string[] {
  const { visits, google, ai, site } = diagnosis.areas
  const f = o.diagnosis.facts
  const out: string[] = []
  if (visits.recent !== null && visits.previous !== null) {
    out.push(f.visits(visits.recent, visits.previous))
  }
  if (google.clicks !== null) out.push(f.clicks(google.clicks))
  if (ai.cited !== null && ai.asked !== null) out.push(f.ai(ai.cited, ai.asked))
  if (site.open !== null) out.push(f.site(site.open))
  return out
}

/**
 * The top of the overview: how the project is doing in one tag and two or three sentences, the
 * numbers behind them, and up to three things to do, by impact, each a way to its page.
 */
export function Diagnosis({ diagnosis }: { diagnosis: OverviewDiagnosis }) {
  const { t } = useCopy()
  const o = t.overview
  const [startError, setStartError] = useState<string | undefined>(undefined)
  const level = LEVEL[diagnosis.level]
  const LevelIcon = level.icon
  const sentences = diagnosis.headline.map((f) => findingText(f, o))
  return (
    <section
      aria-label={o.diagnosis.label}
      data-level={diagnosis.level}
      className="grid overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-[1.35fr_1fr]"
    >
      <div className="min-w-0 border-b border-border p-5 lg:border-r lg:border-b-0">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${level.className}`}
        >
          <LevelIcon aria-hidden className="size-3.5" />
          {o.diagnosis.level[diagnosis.level]}
        </span>
        <p className="mt-3 text-lg leading-snug font-medium text-balance md:text-xl">
          {sentences.map((s) => `${s}.`).join(' ')}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          <MetaLine items={facts(diagnosis, o)} />
        </p>
      </div>
      <div className="min-w-0 space-y-2.5 p-4">
        <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {o.diagnosis.actionsHeading}
        </h2>
        {diagnosis.actions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{o.diagnosis.none}</p>
        ) : (
          <ol className="space-y-2">
            {diagnosis.actions.map((action, index) => {
              const text = actionText(action, o)
              return (
                <li
                  key={action.kind}
                  data-action={action.kind}
                  className="flex items-center gap-3 rounded-lg border border-border bg-background/60 px-3 py-2.5"
                >
                  <span
                    aria-hidden
                    className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-xs font-semibold text-background"
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{text.title}</p>
                    <p className="text-xs text-muted-foreground">{text.detail}</p>
                  </div>
                  {action.kind === 'publish' ? (
                    <RunWeekButton label={text.go} onError={setStartError} />
                  ) : (
                    <Button asChild size="sm">
                      <Link to={action.to}>{text.go}</Link>
                    </Button>
                  )}
                </li>
              )
            })}
          </ol>
        )}
        {startError ? (
          <p role="alert" className="text-xs text-destructive">
            {o.diagnosis.startError}: {startError}
          </p>
        ) : null}
      </div>
    </section>
  )
}
