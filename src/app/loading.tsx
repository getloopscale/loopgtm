// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/loading.tsx. See NOTICE.
import { useCopy } from './lib/copy'

export default function Loading() {
  const { t } = useCopy()
  return (
    <p role="status" className="p-6 text-sm text-muted-foreground">
      {t.layout.loading}
    </p>
  )
}
