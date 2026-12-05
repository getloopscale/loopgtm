import { Alert, Badge, Button, Input } from '@getloopscale/ui'
import { Sigma } from 'lucide-react'
import { useState } from 'react'

import { simulate } from '../../shared/mmm'
import type { MmmResultView, MmmView } from '../../shared/panel'
import { Quiet, Stats, Surface, TABLE } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

const one = (n: number) => n.toFixed(1)
const percent = (share: number) => `${Math.round(share * 100)}%`

type Refresh = 'idle' | 'busy' | 'queued' | { error: string }

/** The history the model still waits for: weeks, sign ups and the channels that can enter it. */
function Collecting({ view }: { view: MmmView }) {
  const { t } = useCopy()
  const m = t.analytics.mix
  const r = view.readiness
  return (
    <>
      <Stats
        label={m.collecting}
        items={[
          { label: m.weeks, value: m.of(r.weeks, r.required) },
          { label: m.signups, value: m.of(r.outcomeTotal, r.outcomeRequired) },
        ]}
      />
      <div className="space-y-3 border-t border-border p-4">
        <p className="text-sm text-muted-foreground">{r.ready ? m.waitingFit : m.why}</p>
        <h3 className="text-xs font-medium text-muted-foreground">{m.channels}</h3>
        {r.channels.length === 0 ? (
          <Quiet>{m.noChannel}</Quiet>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {r.channels.map((c) => (
              <li key={c.channel} className="flex flex-wrap items-center gap-2">
                <Badge variant={c.usable ? 'success' : 'outline'}>
                  {c.usable ? m.enough : m.notEnough}
                </Badge>
                <span>{m.channel(c.channel, c.activeWeeks, r.activeWeeksRequired)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

/** Items per week on each channel, and the sign ups a week that plan would bring. */
function Plan({ result }: { result: MmmResultView }) {
  const { t } = useCopy()
  const m = t.analytics.mix
  const [perWeek, setPerWeek] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      result.channels.map((c) => [c.channel, Math.round(c.recentPerWeek * 10) / 10]),
    ),
  )
  const scenario = simulate(result, perWeek)
  return (
    <section aria-label={m.plan} className="space-y-3 border-t border-border p-4">
      <h3 className="text-sm font-medium">{m.plan}</h3>
      <p className="text-sm text-muted-foreground">{m.planLede}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {result.channels.map((c) => (
          <label key={c.channel} className="space-y-1 text-sm">
            <span className="block text-xs text-muted-foreground">{m.itemsPerWeek(c.channel)}</span>
            <Input
              type="number"
              min={0}
              step={0.5}
              value={perWeek[c.channel] ?? 0}
              onChange={(e) =>
                setPerWeek({ ...perWeek, [c.channel]: Math.max(0, Number(e.target.value) || 0) })
              }
            />
          </label>
        ))}
      </div>
      <p role="status" className="font-medium">
        {m.planResult(one(scenario.expected), one(scenario.low), one(scenario.high))}
      </p>
    </section>
  )
}

function Result({ view, result }: { view: MmmView; result: MmmResultView }) {
  const { t } = useCopy()
  const m = t.analytics.mix
  const total = result.outcomeTotal
  const brought = result.channels.reduce((sum, c) => sum + c.contribution, 0)
  return (
    <>
      {view.readiness.preliminary ? (
        <div className="p-4 pb-0">
          <Alert intent="warning" title={m.preliminary} />
        </div>
      ) : null}
      <Stats
        label={m.heading}
        items={[
          {
            label: m.base,
            value: one(result.baseTotal),
            note: m.shareOf(percent(total > 0 ? result.baseTotal / total : 0)),
          },
          {
            label: m.fromChannels,
            value: one(brought),
            note: m.shareOf(percent(total > 0 ? brought / total : 0)),
          },
          {
            label: m.fit,
            value: `R² ${result.r2.toFixed(2)}`,
            note: m.fitNote(one(result.holdoutError)),
          },
        ]}
      />
      <div className="overflow-x-auto border-t border-border">
        <table className={TABLE.table} aria-label={m.table}>
          <thead className={TABLE.head}>
            <tr>
              <th className={TABLE.th}>{m.channelHead}</th>
              <th className={`${TABLE.th} text-right`}>{m.contribution}</th>
              <th className={`${TABLE.th} text-right`}>{m.range}</th>
              <th className={`${TABLE.th} text-right`}>{m.share}</th>
              <th className={`${TABLE.th} text-right`}>{m.carry}</th>
              <th className={`${TABLE.th} text-right`}>{m.marginal}</th>
            </tr>
          </thead>
          <tbody>
            {result.channels.map((c) => (
              <tr key={c.channel} className={TABLE.row}>
                <td className={`${TABLE.td} min-w-48`}>
                  <span className="font-medium">{c.channel}</span>
                  {c.neverPaused ? (
                    <span className="mt-0.5 block text-xs text-warning">{m.neverPaused}</span>
                  ) : null}
                </td>
                <td className={TABLE.number}>{one(c.contribution)}</td>
                <td className={`${TABLE.number} whitespace-nowrap`}>
                  {one(c.contributionLow)} – {one(c.contributionHigh)}
                </td>
                <td className={TABLE.number}>{percent(c.share)}</td>
                <td className={TABLE.number}>{percent(c.decay)}</td>
                <td className={`${TABLE.number} whitespace-nowrap`}>
                  {m.perWeek(one(c.marginal))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Plan result={result} />
      <div className="border-t border-border">
        <Quiet>{m.caution}</Quiet>
      </div>
    </>
  )
}

/**
 * The marketing mix model of a project: while the history is short, what it still needs; then the
 * sign ups each channel brought, with their range, and a weekly plan to simulate.
 */
export function MarketingMix({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const m = t.analytics.mix
  const mix = useResource<MmmView>(`/api/projects/${projectId}/mmm`, { everyMs: 60_000 })
  const [refresh, setRefresh] = useState<Refresh>('idle')

  const update = async () => {
    setRefresh('busy')
    try {
      await post(`/api/projects/${projectId}/mmm`)
      setRefresh('queued')
    } catch (error) {
      setRefresh({ error: error instanceof Error ? error.message : String(error) })
    }
  }

  if (mix.error) return <Alert intent="destructive" title={m.loadError} description={mix.error} />
  if (!mix.data) return <Quiet role="status">{m.loading}</Quiet>
  const view = mix.data
  return (
    <Surface
      title={m.heading}
      icon={Sigma}
      lede={m.lede}
      action={
        <Button
          size="sm"
          variant="secondary"
          disabled={refresh === 'busy'}
          onClick={() => void update()}
        >
          {refresh === 'busy' ? m.refreshing : m.refresh}
        </Button>
      }
    >
      {refresh === 'queued' ? (
        <div className="p-4 pb-0">
          <Alert intent="info" title={m.queued} />
        </div>
      ) : typeof refresh === 'object' ? (
        <div className="p-4 pb-0">
          <Alert intent="destructive" title={m.refreshError} description={refresh.error} />
        </div>
      ) : null}
      {view.result ? <Result view={view} result={view.result} /> : <Collecting view={view} />}
    </Surface>
  )
}
