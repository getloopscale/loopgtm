import { Alert, Button, Input } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { Newspaper, RefreshCw, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { NewsView } from '../../shared/panel'
import { Quiet, Surface } from '../components/ui/Surface'
import { del, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'

/**
 * The week's stories on the project's topics, which the X and LinkedIn agents may write about, and
 * the sources they come from: the owner's feeds and the Hacker News and Reddit searches.
 */
export function News({ projectId }: { projectId: string }) {
  const { t, language } = useCopy()
  const n = t.news
  const path = `/api/projects/${projectId}/news`
  const view = useResource<NewsView>(path, { everyMs: 60_000 })
  const [feed, setFeed] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function act(work: () => Promise<unknown>, done: string | null) {
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      await work()
      setNote(done)
      await view.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function add(e: FormEvent) {
    e.preventDefault()
    void act(async () => {
      await post(path, { feed: feed.trim() })
      setFeed('')
    }, null)
  }

  const data = view.data
  return (
    <Surface
      title={n.heading}
      icon={Newspaper}
      lede={n.lede}
      count={data?.stories.length}
      action={
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !data?.strategyReady}
          onClick={() => void act(() => post(`${path}/read`), n.started)}
        >
          <RefreshCw aria-hidden className="size-4" />
          {n.read}
        </Button>
      }
    >
      <div className="space-y-4 px-4 py-3">
        {error ? <Alert intent="destructive" title={n.error} description={error} /> : null}
        {note ? <Alert intent="info" title={note} /> : null}
        {view.error ? <Quiet>{view.error}</Quiet> : null}
        {data && !data.strategyReady ? (
          <p className="text-sm text-muted-foreground">{n.needsStrategy}</p>
        ) : null}
        {data?.strategyReady && data.stories.length === 0 ? (
          <p className="text-sm text-muted-foreground">{n.empty}</p>
        ) : null}
        {data && data.stories.length > 0 ? (
          <ul aria-label={n.stories} className="space-y-2">
            {data.stories.map((story) => (
              <li key={story.url} className="text-sm">
                <a
                  href={story.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  {story.title}
                </a>
                <p className="font-mono text-[11px] text-muted-foreground">
                  <MetaLine
                    items={[
                      story.confidence === 'confirmed'
                        ? n.confirmed(story.sourceCount)
                        : n.singleSource,
                      story.sources.join(', '),
                      dateTime(story.publishedAt, language),
                    ]}
                  />
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        {data ? (
          <div className="space-y-2 border-t border-border pt-3">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {n.sources}
            </h3>
            <ul aria-label={n.sources} className="space-y-1">
              {data.sources.map((source) => {
                const name =
                  source.kind === 'rss'
                    ? source.target
                    : source.kind === 'hn'
                      ? 'Hacker News'
                      : 'Reddit'
                return (
                  <li key={source.id} className="flex items-start justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <p className="break-all">{name}</p>
                      {source.failures > 0 && source.lastError ? (
                        <p className="text-xs text-destructive">
                          {n.failing(source.failures, source.lastError)}
                        </p>
                      ) : null}
                    </div>
                    {source.kind === 'rss' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={n.remove(source.target)}
                        disabled={busy}
                        onClick={() => void act(() => del(`${path}/${source.id}`), null)}
                      >
                        <X aria-hidden className="size-4" />
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
            <form onSubmit={add} className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-sm">
                <span className="mb-1 block text-muted-foreground">{n.feedLabel}</span>
                <Input
                  type="url"
                  value={feed}
                  onChange={(e) => setFeed(e.target.value)}
                  placeholder="https://"
                />
              </label>
              <Button size="sm" type="submit" disabled={busy || !feed.trim()}>
                {n.add}
              </Button>
            </form>
          </div>
        ) : null}
      </div>
    </Surface>
  )
}
