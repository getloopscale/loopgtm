import { Button, Input } from '@getloopscale/ui'
import { UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { ProjectView } from '../../shared/panel'
import { Quiet, Surface } from '../components/ui/Surface'
import { put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

type SignupSourceView = { databaseId: string | null }

/** The Cloudflare D1 waiting list Analytics reads the project's sign ups from (issue #25). */
export function SignupSource({ project }: { project: ProjectView }) {
  const { t } = useCopy()
  const c = t.signupSource
  const path = `/api/projects/${project.id}/signups`
  const source = useResource<SignupSourceView>(path)
  const [databaseId, setDatabaseId] = useState('')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function save(next: string | null) {
    setBusy(true)
    setMessage(undefined)
    try {
      await put(path, { databaseId: next })
      setDatabaseId('')
      await source.reload()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void save(databaseId.trim())
  }

  const current = source.data?.databaseId
  return (
    <Surface title={c.heading(project.name)} icon={UserPlus} lede={c.lede} padded>
      {source.error ? <Quiet>{source.error}</Quiet> : null}
      {source.data ? <Quiet>{current ? c.current(current) : c.none}</Quiet> : null}
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={c.label}
          placeholder={c.label}
          value={databaseId}
          onChange={(e) => setDatabaseId(e.target.value)}
          className="h-8 w-80 font-mono text-sm"
        />
        <Button type="submit" size="sm" disabled={busy || databaseId.trim() === ''}>
          {c.save}
        </Button>
        {current ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void save(null)}
          >
            {c.clear}
          </Button>
        ) : null}
      </form>
      {message ? <Quiet>{message}</Quiet> : null}
    </Surface>
  )
}
