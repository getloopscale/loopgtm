import { Badge } from '@getloopscale/ui'

import type { DraftStatus } from '../../shared/panel'
import { useCopy } from '../lib/copy'
import type { Tone } from './ui/Surface'

/** The colour of each status of a card, by what it asks of the owner. */
export const STATUS_TONE: Record<DraftStatus, Tone> = {
  draft: 'warning',
  approved: 'primary',
  scheduled: 'info',
  publishing: 'primary',
  published: 'success',
  skipped: 'neutral',
  failed: 'destructive',
  needs_check: 'warning',
  planned: 'info',
  posted: 'success',
}

const BADGE = {
  draft: 'warning',
  approved: 'primary',
  scheduled: 'accent',
  publishing: 'primary',
  published: 'success',
  skipped: 'outline',
  failed: 'destructive',
  needs_check: 'warning',
  planned: 'accent',
  posted: 'success',
} as const

/** A card's status in the owner's words. */
export function StatusBadge({ status }: { status: DraftStatus }) {
  const { t } = useCopy()
  return (
    <Badge variant={BADGE[status]} className="whitespace-nowrap">
      {t.draftStatus[status]}
    </Badge>
  )
}

/** The channel a card goes to, by its name; a channel LoopGTM does not name yet shows as it is stored. */
export function ChannelTag({ channel }: { channel: string }) {
  const { t } = useCopy()
  return (
    <span className="rounded border border-border px-1.5 font-mono text-[11px] leading-5 text-foreground">
      {t.channels[channel] ?? channel}
    </span>
  )
}
