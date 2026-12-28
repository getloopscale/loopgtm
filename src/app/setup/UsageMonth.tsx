import { Table } from '@getloopscale/ui'
import { Coins } from 'lucide-react'

import type { UsageMonthView } from '../../shared/panel'
import { Quiet, Surface } from '../components/ui/Surface'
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
    <Table.Row key={name} aria-label={name}>
      <Table.Cell>{name}</Table.Cell>
      <Table.Cell align="right" numeric>
        {count(a.calls)}
      </Table.Cell>
      <Table.Cell align="right" numeric>
        {count(a.inputTokens)}
      </Table.Cell>
      <Table.Cell align="right" numeric>
        {count(a.outputTokens)}
      </Table.Cell>
      <Table.Cell align="right" numeric>
        {usd(a.costUsd)}
        {a.unpriced > 0 ? (
          <span className="block text-[11px] text-muted-foreground">{u.unpriced(a.unpriced)}</span>
        ) : null}
      </Table.Cell>
    </Table.Row>
  )
  return (
    <Surface title={u.heading} icon={Coins} lede={u.lede}>
      {view.error ? <Quiet>{view.error}</Quiet> : null}
      {view.data && agents.length === 0 ? <Quiet>{u.empty}</Quiet> : null}
      {agents.length > 0 ? (
        <Table aria-label={u.table(month)}>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>{u.agent}</Table.HeaderCell>
              <Table.HeaderCell align="right">{u.calls}</Table.HeaderCell>
              <Table.HeaderCell align="right">{u.inputTokens}</Table.HeaderCell>
              <Table.HeaderCell align="right">{u.outputTokens}</Table.HeaderCell>
              <Table.HeaderCell align="right">{u.cost}</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {agents.map((a) => row(a.agent, a))}
            {row(u.total, total)}
          </Table.Body>
        </Table>
      ) : null}
    </Surface>
  )
}
