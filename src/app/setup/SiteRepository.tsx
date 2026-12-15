import { Button, Input } from '@getloopscale/ui'
import { useState, type FormEvent } from 'react'

import type { ProjectView } from '../../shared/panel'
import { PlatformMark } from '../components/ui/PlatformMark'
import { Quiet, Surface } from '../components/ui/Surface'
import { put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

type Repo = { owner: string; name: string; base: string }
type SiteRepoView = { repo: Repo | null; installUrl: string | null }
type ReachableView = {
  configured: boolean
  installUrl: string | null
  truncated: boolean
  repos: { owner: string; name: string; defaultBranch: string; private: boolean }[]
}

const SELECT =
  'h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-50'

/**
 * The GitHub repository a project's articles and code fixes go to as pull requests, reached through
 * the LoopGTM GitHub App: the connected one, a picker of the repositories the App reaches, and the
 * link that installs the App on more.
 */
export function SiteRepository({ project }: { project: ProjectView }) {
  const { t } = useCopy()
  const c = t.siteRepository
  const path = `/api/projects/${project.id}/site-repo`
  const current = useResource<SiteRepoView>(path, { everyMs: 60_000 })
  const reachable = useResource<ReachableView>(`${path}/reachable`, { everyMs: 300_000 })
  const [picked, setPicked] = useState('')
  const [base, setBase] = useState('')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  const repos = reachable.data?.repos ?? []
  const installUrl = reachable.data?.installUrl ?? current.data?.installUrl ?? null

  function pick(value: string) {
    setPicked(value)
    const found = repos.find((r) => `${r.owner}/${r.name}` === value)
    setBase(found?.defaultBranch ?? '')
  }

  async function save(next: Repo | null) {
    setBusy(true)
    setMessage(undefined)
    try {
      await put(path, { repo: next })
      setPicked('')
      setBase('')
      await current.reload()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const [owner, name] = picked.split('/')
    if (!owner || !name || base.trim() === '') return
    void save({ owner, name, base: base.trim() })
  }

  const connected = current.data?.repo
  return (
    <Surface
      title={c.heading(project.name)}
      mark={<PlatformMark platform="github" size="sm" />}
      lede={c.lede}
      padded
    >
      {current.error ? <Quiet>{current.error}</Quiet> : null}
      {current.data ? (
        <div className="flex flex-wrap items-center gap-2">
          <Quiet>
            {connected ? c.current(`${connected.owner}/${connected.name}`, connected.base) : c.none}
          </Quiet>
          {connected ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void save(null)}
            >
              {c.disconnect}
            </Button>
          ) : null}
        </div>
      ) : null}
      {reachable.error ? <Quiet>{reachable.error}</Quiet> : null}
      {reachable.data && !reachable.data.configured ? <Quiet>{c.noApp}</Quiet> : null}
      {reachable.data?.configured ? (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <select
            aria-label={c.pick}
            value={picked}
            disabled={busy}
            onChange={(e) => pick(e.target.value)}
            className={SELECT}
          >
            <option value="">{repos.length ? c.choose : c.noneReachable}</option>
            {repos.map((r) => (
              <option key={`${r.owner}/${r.name}`} value={`${r.owner}/${r.name}`}>
                {`${r.owner}/${r.name}`}
              </option>
            ))}
          </select>
          <Input
            aria-label={c.base}
            placeholder={c.base}
            value={base}
            onChange={(e) => setBase(e.target.value)}
            className="h-8 w-40 font-mono text-sm"
          />
          <Button type="submit" size="sm" disabled={busy || !picked || base.trim() === ''}>
            {c.connect}
          </Button>
        </form>
      ) : null}
      {reachable.data?.truncated ? <Quiet>{c.truncated}</Quiet> : null}
      {installUrl ? (
        <p className="text-sm">
          <a href={installUrl} target="_blank" rel="noreferrer" className="underline">
            {c.install}
          </a>{' '}
          <span className="text-muted-foreground">{c.installHint}</span>
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </Surface>
  )
}
