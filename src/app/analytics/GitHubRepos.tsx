import { Alert, Button, Checkbox, Table, Textarea } from '@getloopscale/ui'
import { GitFork, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { GitHubRepoView } from '../../shared/panel'
import { Quiet, Surface } from '../components/ui/Surface'
import { del, patch, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

/** The GitHub repositories the project follows, their numbers, and where to add or remove one. */
export function GitHubRepos({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const g = t.githubRepos
  const path = `/api/projects/${projectId}/github`
  const view = useResource<{ repos: GitHubRepoView[] }>(path, { everyMs: 300_000 })
  const repos = view.data?.repos ?? []
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  async function act(work: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await work()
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
      await post(path, { repos: lines })
      setText('')
    })
  }

  const number = (value: number | null, repo: GitHubRepoView) =>
    value !== null ? (
      value
    ) : (
      <span className="text-muted-foreground" title={repo.trafficError ?? undefined}>
        {repo.trafficError ? g.noTraffic : g.notYet}
      </span>
    )

  return (
    <Surface title={g.heading} icon={GitFork} lede={g.lede} count={repos.length}>
      <div className="space-y-3 px-4 py-3">
        {error ? <Alert intent="destructive" title={g.error} description={error} /> : null}
        {view.error ? <Quiet>{view.error}</Quiet> : null}
        {view.data && repos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{g.empty}</p>
        ) : null}
        {repos.length > 0 ? (
          <div className="overflow-x-auto">
            <Table aria-label={g.table}>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>{g.repo}</Table.HeaderCell>
                  <Table.HeaderCell align="right">{g.stars}</Table.HeaderCell>
                  <Table.HeaderCell align="right">{g.starsWeek}</Table.HeaderCell>
                  <Table.HeaderCell align="right">{g.views}</Table.HeaderCell>
                  <Table.HeaderCell align="right">{g.viewers}</Table.HeaderCell>
                  <Table.HeaderCell align="right">{g.clones}</Table.HeaderCell>
                  <Table.HeaderCell>{g.referrers}</Table.HeaderCell>
                  <Table.HeaderCell>{g.releasePosts}</Table.HeaderCell>
                  <Table.HeaderCell>
                    <span className="sr-only">{g.remove}</span>
                  </Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {repos.map((repo) => (
                  <Table.Row key={repo.id} aria-label={repo.fullName}>
                    <Table.Cell>
                      <a
                        href={`https://github.com/${repo.fullName}`}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2"
                      >
                        {repo.fullName}
                      </a>
                    </Table.Cell>
                    <Table.Cell align="right">{repo.stars ?? g.notYet}</Table.Cell>
                    <Table.Cell align="right">{repo.starsWeek ?? g.notYet}</Table.Cell>
                    <Table.Cell align="right">{number(repo.views, repo)}</Table.Cell>
                    <Table.Cell align="right">{number(repo.viewers, repo)}</Table.Cell>
                    <Table.Cell align="right">{number(repo.clones, repo)}</Table.Cell>
                    <Table.Cell>
                      {repo.referrers
                        .slice(0, 3)
                        .map((r) => `${r.referrer} (${r.views})`)
                        .join(', ')}
                    </Table.Cell>
                    <Table.Cell>
                      <Checkbox
                        aria-label={`${g.releasePosts} ${repo.fullName}`}
                        checked={repo.releasePosts}
                        disabled={busy}
                        onCheckedChange={(on) => {
                          const releasePosts = on === true
                          void act(() => patch(`${path}/${repo.id}`, { releasePosts }))
                        }}
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${g.remove} ${repo.fullName}`}
                        disabled={busy}
                        onClick={() => void act(() => del(`${path}/${repo.id}`))}
                      >
                        <Trash2 aria-hidden className="size-4" />
                      </Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        ) : null}
        {repos.some((r) => r.trafficError) ? (
          <p className="text-sm text-muted-foreground">{g.trafficHelp}</p>
        ) : null}
        <form onSubmit={add} className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">{g.addLabel}</span>
            <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={busy || lines.length === 0}>
            {g.add}
          </Button>
        </form>
      </div>
    </Surface>
  )
}
