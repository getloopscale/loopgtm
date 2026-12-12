import { useTheme } from 'loopzero-ui'
import { CircleCheck, CircleHelp, CircleX, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router'

import type { OverviewStatus } from '../../../shared/panel'
import { useCopy } from '../../lib/copy'
import { TABLE } from '../ui/Surface'
import type { ChartText } from './charts'

/** The assistants by the names their makers use. */
export const ENGINES: Record<string, string> = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  perplexity: 'Perplexity',
}

export const engineName = (engine: string) => ENGINES[engine] ?? engine

/** How the numbers, days and charts of the overview read in the owner's language and theme. */
export function useOverviewFormat() {
  const { language } = useCopy()
  const { mode } = useTheme()
  return useMemo(() => {
    const number = new Intl.NumberFormat(language, { maximumFractionDigits: 1 })
    const dayFormat = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    })
    const day = (iso: string) => dayFormat.format(new Date(`${iso}T00:00:00Z`))
    const chart: ChartText = {
      mode: mode === 'dark' ? 'dark' : 'light',
      // The page's own font, so the charts read as part of it; a chart cannot resolve a CSS variable.
      fontFamily:
        typeof document === 'undefined' ? undefined : getComputedStyle(document.body).fontFamily,
      day,
      number: (n: number) => number.format(n),
    }
    return { number: (n: number) => number.format(n), day, chart }
  }, [language, mode])
}

const STATUS: Record<OverviewStatus, { icon: LucideIcon; className: string }> = {
  good: { icon: CircleCheck, className: 'bg-success/10 text-success' },
  warn: { icon: TriangleAlert, className: 'bg-warning/10 text-warning' },
  bad: { icon: CircleX, className: 'bg-destructive/10 text-destructive' },
  unknown: { icon: CircleHelp, className: 'bg-muted text-muted-foreground' },
}

/** A status as an icon and a word on a tint, so it never rests on colour alone. */
export function StatusBadge({ status, label }: { status: OverviewStatus; label: string }) {
  const { icon: Icon, className } = STATUS[status]
  return (
    <span
      data-status={status}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${className}`}
    >
      <Icon aria-hidden className="size-3" />
      {label}
    </span>
  )
}

/** A chart's numbers as a table, folded under the chart: the way to read them without a mouse. */
export function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string
  columns: string[]
  rows: (string | number)[][]
}) {
  const { t } = useCopy()
  return (
    <details className="border-t border-border">
      <summary className="cursor-pointer px-4 py-2 text-xs text-muted-foreground hover:text-foreground">
        {t.overview.table.show}
      </summary>
      <div className="max-h-72 overflow-auto">
        <table className={TABLE.table}>
          <caption className="sr-only">{caption}</caption>
          <thead className={TABLE.head}>
            <tr>
              {columns.map((column, i) => (
                <th
                  key={column}
                  scope="col"
                  className={i === 0 ? TABLE.th : `${TABLE.th} text-right`}
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className={TABLE.row}>
                {row.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className={`${TABLE.td} font-normal`}>
                      {cell}
                    </th>
                  ) : (
                    <td key={i} className={TABLE.number}>
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

/** A source is missing for a reason a connection fixes, rather than because it failed. */
export const CONNECTABLE = new Set(['not_configured', 'not_connected', 'no_property'])

/** In place of a number: the way to connect the source, or why it could not be read. */
export function MissingSource({
  reason,
  to,
  connect,
}: {
  reason: string
  to: string
  connect: string
}) {
  const { t } = useCopy()
  const fixable = CONNECTABLE.has(reason) || to !== '/setup'
  if (reason === 'no_data') {
    return <p className="text-xs text-muted-foreground">{t.overview.health.noData}</p>
  }
  return fixable ? (
    <Link to={to} className="text-sm text-primary underline-offset-2 hover:underline">
      {connect}
    </Link>
  ) : (
    <p className="line-clamp-2 text-xs text-destructive" title={reason}>
      {reason}
    </p>
  )
}

/** The small "more" link at the right of a block's heading. */
export function More({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="text-xs text-primary underline-offset-2 hover:underline">
      {children}
    </Link>
  )
}
