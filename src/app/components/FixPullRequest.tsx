import { Button } from '@getloopscale/ui'
import { GitPullRequest } from 'lucide-react'
import { useState } from 'react'

import { post } from '../lib/api'
import { useCopy } from '../lib/copy'

/**
 * The link to the pull request that fixes a finding or a GEO gap, or the button that asks the coding
 * agent for one. The link shows up once the page reads the item again after the agent opened it.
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
  const [state, setState] = useState<'idle' | 'asking' | 'asked'>('idle')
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
  if (state === 'asked') {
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
      ) : null}
    </div>
  )
}
