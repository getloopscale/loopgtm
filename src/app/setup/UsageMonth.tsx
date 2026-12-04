import { Coins } from 'lucide-react'

import type { UsageMonthView } from '../../shared/panel'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

type Totals = Omit<UsageMonthView['agents'][number], 'agent'>

const usd = (value: number) => `$${value.toLocaleString('en-US', { maximumSignificantDigits: 6 })}`
const count = (value: number) => value.toLocaleString('en-US')

/** Each agent's model and paid API calls in a month, with the cost of the calls that have a price. */
export function UsageMonth({ month }: { month: string }) {
  const { t } = useCopy()
  const u = t.usage
  const view = useResource<UsageMonthView>(`/api/usage?month=${month}`, { everyMs: 60_000 })
  const agents = view.data?.agents ?? []
  const total = agents.reduce<Totals>(
    (sum, a) => ({
      calls: sum.calls + a.calls,
      inputTokens: sum.inputTokens + a.inputTokens,
      outputTokens: sum.outputTokens + a.outputTokens,
      costUsd: sum.costUsd + a.costUsd,
      unpriced: sum.unpriced + a.unpriced,
    }),
    { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unpriced: 0 },
  )
  const row = (name: string, a: Totals) => (
    <tr key={name} aria-label={name} className={TABLE.row}>
      <td className={TABLE.td}>{name}</td>
      <td className={TABLE.number}>{count(a.calls)}</td>
      <td className={TABLE.number}>{count(a.inputTokens)}</td>
      <td className={TABLE.number}>{count(a.outputTokens)}</td>
      <td className={TABLE.number}>
        {usd(a.costUsd)}
        {a.unpriced > 0 ? (
          <span className="block text-[11px] text-muted-foreground">{u.unpriced(a.unpriced)}</span>
        ) : null}
      </td>
    </tr>
  )
  return (
    <Surface title={u.heading} icon={Coins} lede={u.lede}>
      {view.error ? <Quiet>{view.error}</Quiet> : null}
      {view.data && agents.length === 0 ? <Quiet>{u.empty}</Quiet> : null}
      {agents.length > 0 ? (
        <table aria-label={u.table(month)} className={TABLE.table}>
          <thead className={TABLE.head}>
            <tr>
              <th className={TABLE.th}>{u.agent}</th>
              <th className={`${TABLE.th} text-right`}>{u.calls}</th>
              <th className={`${TABLE.th} text-right`}>{u.inputTokens}</th>
              <th className={`${TABLE.th} text-right`}>{u.outputTokens}</th>
              <th className={`${TABLE.th} text-right`}>{u.cost}</th>
            </tr>
          </thead>
          <tbody>
            {agents.map((a) => row(a.agent, a))}
            {row(u.total, total)}
          </tbody>
        </table>
      ) : null}
    </Surface>
  )
}
