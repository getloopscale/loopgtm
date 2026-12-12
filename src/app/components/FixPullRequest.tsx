import { Button } from '@getloopscale/ui'
import { GitPullRequest } from 'lucide-react'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'

import type { CodeFixView } from '../../shared/panel'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import type { Copy } from '../lib/copy/en'
import { useResource } from '../lib/live'

/** The newest fix attempt of each audit finding or GEO answer, from a list sorted newest first. */
export function latestAttempts(fixes: readonly CodeFixView[]): ReadonlyMap<string, CodeFixView> {
  const latest = new Map<string, CodeFixView>()
  for (const fix of fixes) if (!latest.has(fix.sourceId)) latest.set(fix.sourceId, fix)
  return latest
}

const Attempts = createContext<ReadonlyMap<string, CodeFixView>>(new Map())

/** Gives every fix button below it the last attempt of its item. */
export function CodeFixAttempts({
  attempts,
  children,
}: {
  attempts: ReadonlyMap<string, CodeFixView>
  children: ReactNode
}) {
  return <Attempts.Provider value={attempts}>{children}</Attempts.Provider>
}

/** Reads a project's fix attempts once for the whole page, as often as the page reads its own data. */
export function useCodeFixAttempts(
  projectId: string,
  everyMs: number,
): ReadonlyMap<string, CodeFixView> {
  const fixes = useResource<{ fixes: CodeFixView[] }>(`/api/projects/${projectId}/fixes`, {
    everyMs,
  })
  return useMemo(() => latestAttempts(fixes.data?.fixes ?? []), [fixes.data])
}

/** A failure reason the owner can act on, or the job's own words for one the panel does not know. */
function reason(error: string | null, t: Copy): string {
  if (error && /gave no answer/i.test(error)) return t.codeFix.reasons.noAnswer
  return error ?? ''
}

/**
 * The link to the pull request that fixes a finding or a GEO gap, or the button that asks the coding
 * agent for one. Next to the button it says how the last attempt ended when it opened nothing: why
 * it failed, or that it found nothing to change. The link shows up once the page reads the item
 * again after the agent opened it.
 */
export function FixPullRequest({
  projectId,
  source,
  sourceId,
  pullRequestUrl,
}: {
  projectId: string
  source: 'audit' | 'geo'
  sourceId: string
  pullRequestUrl: string | null
}) {
  const { t } = useCopy()
  const last = useContext(Attempts).get(sourceId) ?? null
  const [state, setState] = useState<'idle' | 'asking' | 'asked'>('idle')
  // The attempt that was the last one when the owner asked: a newer one is the answer to the ask.
  const [askedOver, setAskedOver] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (pullRequestUrl) {
    return (
      <a
        href={pullRequestUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-sm underline underline-offset-2"
      >
        <GitPullRequest aria-hidden className="size-3.5" />
        {t.codeFix.view}
      </a>
    )
  }
  const answered = last !== null && last.id !== askedOver && last.state !== 'working'
  if ((state === 'asked' && !answered) || (state === 'idle' && last?.state === 'working')) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t.codeFix.asked}
      </p>
    )
  }
  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={state === 'asking'}
        onClick={async () => {
          setState('asking')
          setError(null)
          try {
            await post(`/api/projects/${projectId}/fixes`, { source, sourceId })
            setAskedOver(last?.id ?? null)
            setState('asked')
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
            setState('idle')
          }
        }}
      >
        <GitPullRequest aria-hidden className="size-3.5" />
        {t.codeFix.open}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : last?.state === 'failed' ? (
        <p role="alert" className="text-sm text-destructive">
          {t.codeFix.failed} {reason(last.error, t)}
        </p>
      ) : last?.state === 'no_change' ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t.codeFix.noChange} {last.summary ?? ''}
        </p>
      ) : null}
    </div>
  )
}
