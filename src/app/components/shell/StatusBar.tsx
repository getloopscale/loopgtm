// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/StatusBar.tsx. See NOTICE.
import { Link } from 'react-router'

import { useCopy } from '../../lib/copy'

const cell =
  'flex h-full items-center gap-1.5 px-2.5 transition-colors hover:bg-muted/60 hover:text-foreground'

function Dot({ tone }: { tone: string }) {
  return <span aria-hidden className={`size-1.5 rounded-full ${tone}`} />
}

/**
 * The strip under every page: the cards that wait for the owner's decision and how many projects LoopGTM works on, each a way to
 * the page that says more. It repeats nothing the page shows; it is what stays in sight on any page.
 */
export function StatusBar({ waiting, projects }: { waiting: number; projects?: number }) {
  const { t } = useCopy()
  return (
    <footer
      aria-label={t.statusBar.label}
      className="flex h-7 shrink-0 items-stretch border-t border-border bg-card font-mono text-[11px] tabular-nums text-muted-foreground"
    >
      <Link to="/queue" className={cell}>
        <Dot tone={waiting > 0 ? 'bg-warning' : 'bg-muted-foreground/50'} />
        {t.statusBar.waiting(waiting)}
      </Link>
      {projects === undefined ? null : (
        <Link to="/projects" className={`${cell} ml-auto`}>
          <Dot tone={projects > 0 ? 'bg-success' : 'bg-muted-foreground/50'} />
          {t.statusBar.projects(projects)}
        </Link>
      )}
    </footer>
  )
}
