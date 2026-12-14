import { Button, Input } from '@getloopscale/ui'
import { Clapperboard } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Quiet, Surface } from '../components/ui/Surface'
import { del, put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

type StudioView = { source: 'setup' | 'environment' | null }

const PATH = '/api/studio'
const NEW_TOKEN_URL = 'https://modal.com/settings/tokens'

/**
 * Whether the video studio is on, and where the owner saves or removes the Modal token it runs
 * with. The server checks a token with Modal before keeping it and never sends it back.
 */
export function VideoStudio() {
  const { t } = useCopy()
  const c = t.videoStudio
  const state = useResource<StudioView>(PATH, { everyMs: 60_000 })
  const [tokenId, setTokenId] = useState('')
  const [tokenSecret, setTokenSecret] = useState('')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function run(change: () => Promise<unknown>) {
    setBusy(true)
    setMessage(undefined)
    try {
      await change()
      setTokenId('')
      setTokenSecret('')
      await state.reload()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (tokenId.trim() === '' || tokenSecret.trim() === '') return
    void run(() => put(PATH, { tokenId: tokenId.trim(), tokenSecret: tokenSecret.trim() }))
  }

  const source = state.data?.source
  return (
    <Surface title={c.heading} icon={Clapperboard} lede={c.lede} padded>
      {state.error ? <Quiet>{state.error}</Quiet> : null}
      {state.data ? (
        <div className="flex flex-wrap items-center gap-2">
          <Quiet>
            {source === 'setup'
              ? c.fromSetup
              : source === 'environment'
                ? c.fromEnvironment
                : c.off}
          </Quiet>
          {source === 'setup' ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void run(() => del(PATH))}
            >
              {c.disconnect}
            </Button>
          ) : null}
        </div>
      ) : null}
      {state.data && source !== 'setup' ? (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={c.tokenId}
            placeholder="ak-…"
            autoComplete="off"
            value={tokenId}
            onChange={(e) => setTokenId(e.target.value)}
            className="h-8 w-56 font-mono text-sm"
          />
          <Input
            type="password"
            aria-label={c.tokenSecret}
            placeholder="as-…"
            autoComplete="off"
            value={tokenSecret}
            onChange={(e) => setTokenSecret(e.target.value)}
            className="h-8 w-56 font-mono text-sm"
          />
          <Button
            type="submit"
            size="sm"
            disabled={busy || tokenId.trim() === '' || tokenSecret.trim() === ''}
          >
            {c.connect}
          </Button>
          <a
            href={NEW_TOKEN_URL}
            target="_blank"
            rel="noreferrer"
            className="text-sm underline underline-offset-2"
          >
            {c.newToken}
          </a>
        </form>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </Surface>
  )
}
