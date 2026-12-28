// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/SetupCount.tsx. See NOTICE.
import type { SetupReport } from '../../../shared/panel'

/** How many setup items are not ok. Every one of them is needed, so the tone is always the destructive one. */
export type SetupAttention = { count: number }

/** How many items of the setup report are not ok; none while there is no report or all are ok. */
export function setupAttention(report: SetupReport | undefined): SetupAttention | undefined {
  if (!report) return undefined
  const count = report.items.filter((i) => i.status !== 'ok').length
  return count === 0 ? undefined : { count }
}

/** The shape every count in the menu has, so two entries with a number never look like two kinds of thing. */
export const COUNT = 'rounded px-1.5 font-mono text-[11px] font-medium tabular-nums'

// The number is the foreground on a tint of the tone: destructive text on the destructive fill is not read at 4.5.
export const TONE = 'bg-destructive/25 text-foreground'

/** The number on the Setup entry of the menu. */
export function SetupCount({
  attention,
  className = '',
}: {
  attention: SetupAttention
  className?: string
}) {
  return (
    <span aria-hidden data-tone="destructive" className={`${className} ${COUNT} ${TONE}`}>
      {attention.count}
    </span>
  )
}
